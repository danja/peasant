#!/usr/bin/env node
// peasant -- an LLM coding harness for the poor.
//
// Dispatch only. Each command lives in src/cli/, because five commands in one
// file is five reasons for it to change.

import fs from 'node:fs';
import path from 'node:path';
import { addAbortSignal } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { assertRunnable } from '../src/compat/Preflight.js';
import { load, problemsOf } from '../src/config/Env.js';
import { Terminal } from '../src/ui/Terminal.js';
import { ask } from '../src/cli/ask.js';
import { run } from '../src/cli/run.js';
import { session } from '../src/cli/session.js';
import { providers, models, doctor } from '../src/cli/info.js';
import { sessions } from '../src/cli/sessions.js';
import { mcp } from '../src/cli/mcp.js';
import { mcpServer } from '../src/cli/mcp-server.js';
import { serve } from '../src/cli/serve.js';

const PKG = JSON.parse(fs.readFileSync(
  path.resolve(fileURLToPath(import.meta.url), '../../package.json'), 'utf8',
));

// What a shell reports for a command that SIGPIPE ended: 128 + 13.
const READER_GONE = 141;

const USAGE = `peasant ${PKG.version} -- ${PKG.description}

  peasant                  start an interactive session
  peasant --resume [id]    continue the last session in this directory, or one by id
  peasant serve            the interactive session in a browser; --resume works here too
  peasant sessions         list kept sessions
  peasant mcp              list configured MCP servers and the tools they offer
  peasant jiggy-export <session> <new-folder> [intent.json]
                           convert a Jiggy archive to a REAPER project offline
  peasant mcp-server [dir] serve the read-only delegate tool over MCP stdio
  peasant ask <prompt>     ask a question, streamed -- no tools, no file access
  peasant run <task|->     work on a task, or read it from piped stdin with -
  peasant providers        show which providers are configured and what they report
  peasant models           list the chat models each provider offers
  peasant doctor           check the runtime, the search engine and the configuration

  --mcp=NAME,...           select MCP servers for a session, run or mcp (none disables MCP)
  --host=ADDRESS           for serve, where to listen: the whole network unless given, 127.0.0.1 for this machine only
  --port=NUMBER            for serve, 4180 unless given
  --allow-all              run tools without asking
  --answer-only            for run, print only the final answer to stdout
  --json                   for run, print versioned JSONL events to stdout
  --read-only              for run, offer only workspace file reading and search
  --timeout=SECONDS        for run, set a wall-clock deadline
  --no-tool-check          skip doctor's tool-call check, which spends a few tokens
  --version                print the version
  --help                   this

Providers are tried in PEASANT_PROVIDERS order, and peasant moves on to the next
when the current one is rate limited, unavailable or failing. Set
PEASANT_ROTATE=off to pin every request to the first provider instead.

Configuration is read from ~/.config/peasant/.env, then ./.env, then the
environment -- later wins. Keys belong in the user-level file; the working
directory is the workspace peasant works ON. Run "peasant doctor" to see which
files were found. See example.env for every setting and every provider.`;

async function main(argv) {
  const term = new Terminal();

  if (argv.includes('--version')) { term.line(PKG.version); return 0; }
  if (argv.includes('--help') || argv.includes('-h')) { term.line(USAGE); return 0; }

  assertRunnable();

  if (argv[0] === 'mcp-server') {
    if (argv.length > 2 || argv[1]?.startsWith('-')) {
      term.error('usage: peasant mcp-server [workspace]');
      return 64;
    }
    if (argv[1]) process.chdir(argv[1]);
  }

  const env = load();
  // Named rather than fatal: usually somebody else's project .env, in a dialect
  // peasant does not speak and has no business speaking.
  for (const problem of problemsOf(env)) {
    term.error(term.paint(`  ${problem}`, 'yellow'));
  }
  const allowAll = argv.includes('--allow-all');
  // `doctor` asks each provider's model to make one tool call, which is the only
  // part of it that spends tokens. On by default -- a check that must be
  // remembered is a check that will not be run -- and this turns it off for when
  // the budget matters more than the answer.
  const noToolCheck = argv.includes('--no-tool-check');
  const resumeAt = argv.indexOf('--resume');
  // `--resume` alone means the latest here; `--resume <id>` names one. The id
  // is only the next argument if it is not itself a flag or a command.
  const resume = resumeAt === -1
    ? null
    : (argv[resumeAt + 1] && !argv[resumeAt + 1].startsWith('--') && /^\d{8}T\d{6}-/.test(argv[resumeAt + 1])
      ? argv[resumeAt + 1]
      : true);
  const rest = argv.filter((a) => !a.startsWith('--') && a !== resume);
  const [command, ...words] = rest;
  const choices = argv.filter(a => a === '--mcp' || a.startsWith('--mcp='));
  let selected = null;
  if (choices.length) {
    const names = choices[0].slice(6).split(',').map(s => s.trim());
    if (choices.length !== 1 || names.some(n => !n) || (names.includes('none') && names.length > 1)
        || ![undefined, 'mcp', 'run', 'serve'].includes(command) || argv.includes('--read-only')) {
      term.error('Use --mcp=name,other or --mcp=none once with mcp, an interactive session, serve or a writable run.');
      return 64;
    }
    selected = new Set(names[0] === 'none' ? [] : names);
  }
  const answerOnly = argv.includes('--answer-only');
  const json = argv.includes('--json');
  const readOnly = argv.includes('--read-only');
  const timeoutArg = argv.find((arg) => arg === '--timeout' || arg.startsWith('--timeout='));
  const timeout = timeoutArg ? Number(timeoutArg.split('=')[1]) : null;
  if ((answerOnly || json || readOnly || timeoutArg) && command !== 'run') {
    term.error('--answer-only, --json, --read-only and --timeout are only supported by run');
    return 64;
  }
  if (answerOnly && json) {
    term.error('--answer-only and --json are mutually exclusive');
    return 64;
  }
  if (timeoutArg && (!Number.isInteger(timeout) || timeout < 1 || timeout > 86_400)) {
    term.error('--timeout requires --timeout=SECONDS, from 1 to 86400');
    return 64;
  }

  const valueOf = (flag) => argv.find((arg) => arg === flag || arg.startsWith(`${flag}=`))?.slice(flag.length + 1);
  const host = valueOf('--host');
  const portArg = valueOf('--port');
  const port = portArg === undefined ? undefined : Number(portArg);
  if ((host !== undefined || port !== undefined) && command !== 'serve') {
    term.error('--host and --port are only supported by serve');
    return 64;
  }
  if (host === '' || portArg === '' || (port !== undefined && !(Number.isInteger(port) && port >= 0 && port <= 65_535))) {
    term.error('serve takes --host=ADDRESS and --port=NUMBER, from 0 to 65535');
    return 64;
  }

  const controller = new AbortController();
  const deadline = new DOMException('run deadline exceeded', 'AbortError');
  const timer = timeout === null ? null : setTimeout(() => controller.abort(deadline), timeout * 1000);
  timer?.unref();
  const onSigint = () => controller.abort();
  const signal = controller.signal;
  const event = json ? (type, fields) => term.line(JSON.stringify({ type, ...fields })) : null;

  // The interactive session handles Ctrl-C itself, per prompt: there, an
  // interrupt cancels the request and keeps the conversation.
  const interactive = command === undefined;
  if (!interactive) process.on('SIGINT', onSigint);

  // Work nobody can see is stopped. A listing is over by the time this is
  // called, so it still ends with 0. The interactive session has no signal of
  // its own to stop it by, and has saved every step so far.
  const readerGone = new DOMException('nothing is reading the output', 'AbortError');
  term.onReaderGone(() => (interactive ? process.exit(READER_GONE) : controller.abort(readerGone)));

  try {
    switch (command) {
      case undefined: return await session(term, env, { allowAll, resume, selected });
      case 'serve':
        if (words.length > 0) {
          term.error('usage: peasant serve [--host=ADDRESS] [--port=NUMBER]');
          return 64;
        }
        return await serve(term, env, { allowAll, resume, selected, host, port, signal });
      case 'jiggy-export': {
        if (words.length < 2 || words.length > 3) {
          term.error('usage: peasant jiggy-export <session> <new-folder> [intent.json]');
          return 64;
        }
        const { exportProject } = await import('../src/jiggy/export.js');
        term.line(await exportProject(...words));
        return 0;
      }
      case 'ask': return await ask(term, env, words.join(' '), { signal });
      case 'run': {
        event?.('run.started', { schema: 1 });
        let task = words.join(' ');
        if (words.length === 1 && task === '-') {
          if (process.stdin.isTTY) {
            term.error('run - requires piped stdin');
            event?.('run.completed', { status: 'usage', exit_code: 64 });
            return 64;
          }
          process.stdin.setEncoding('utf8');
          task = '';
          for await (const chunk of addAbortSignal(signal, process.stdin)) task += chunk;
        }
        const trace = answerOnly || json ? new Terminal({ out: process.stderr }) : term;
        const outcome = await run(trace, env, task, { allowAll, readOnly, signal, event, selected });
        if (answerOnly && outcome.exit_code === 0) term.line(outcome.answer);
        event?.('run.completed', outcome);
        return outcome.exit_code;
      }
      case 'providers': return await providers(term, env, { signal });
      case 'models': return await models(term, env, { signal });
      case 'sessions': return await sessions(term, env);
      case 'mcp': return await mcp(term, env, { signal, selected });
      case 'mcp-server': return await mcpServer(term, env, { signal, version: PKG.version });
      case 'doctor': return await doctor(term, env, PKG, { signal, toolCheck: !noToolCheck });
      default:
        term.error(`unknown command ${JSON.stringify(command)}\n\n${USAGE}`);
        return 64;
    }
  } catch (e) {
    if (signal.reason === deadline) {
      term.error(deadline.message);
      event?.('run.completed', { status: 'timeout', exit_code: 2 });
      return 2;
    }
    if (signal.reason === readerGone) return READER_GONE;
    if (e?.name === 'AbortError') {
      term.endLine();
      term.error(term.paint('interrupted', 'grey'));
      event?.('run.completed', { status: 'interrupted', exit_code: 130 });
      return 130;
    }
    term.endLine();
    term.error(term.paint(e.message, 'red'));
    event?.('run.completed', { status: 'error', exit_code: 70 });
    return 70;
  } finally {
    clearTimeout(timer);
    if (!interactive) process.off('SIGINT', onSigint);
  }
}

main(process.argv.slice(2))
  .then((code) => { process.exitCode = code; })
  .catch((e) => {
    process.exitCode = 70;
    // A fresh Terminal rather than the one main() built: this path exists for
    // failures that happened before, or instead of, that one being usable.
    new Terminal().error(String(e?.stack ?? e));
  });
