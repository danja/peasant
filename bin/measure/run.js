// One run of one task: a fresh copy of its files, the real agent loop, then the
// task's own check. Every figure comes from what the provider reported.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Conversation } from '../../src/agent/Conversation.js';
import { systemPrompt } from '../../src/agent/prompt.js';
import { makeLoop } from '../../src/cli/agent.js';
import { build } from '../../src/cli/context.js';
import { byName } from '../../src/provider/ProfileRegistry.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHECK_TIMEOUT_MS = 20_000;

// What a run may use. No bash: the workspace confines the file tools, and
// nothing confines a shell.
const TOOLS = ['read', 'ls', 'glob', 'grep', 'write', 'edit'];

// The settings one run is made under. Only the named provider, never another: a
// run that rotated partway measures nothing.
export function settings(env, { provider, window = null, vary = {} }) {
  const out = {
    ...env, ...vary, PEASANT_PROVIDERS: provider, PEASANT_ROTATE: 'off', PEASANT_PERMISSION_MODE: 'deny',
  };
  if (window !== null) {
    const { contextWindowVar } = byName(provider);
    if (!contextWindowVar) throw new Error(`${provider} has no setting for its window, so --window cannot be used with it`);
    out[contextWindowVar] = String(window);
  }
  return out;
}

export async function runOnce(task, env, { term, signal, timeoutMs, keep = false, trace = null }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `peasant-measure-${task.name}-`)));
  try {
    for (const [name, content] of Object.entries(task.files)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), content);
    }
    const figures = await drive(task, root, env, { term, signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]), stop: signal, trace });
    const checks = await check(task.name, root);
    return {
      ...figures,
      right: checks.filter((c) => c.ok).length,
      total: checks.length,
      passed: checks.every((c) => c.ok),
      missed: checks.filter((c) => !c.ok).map((c) => c.name),
      root: keep ? root : null,
    };
  } finally {
    if (!keep) fs.rmSync(root, { recursive: true, force: true });
  }
}

async function drive(task, root, env, { term, signal, stop, trace }) {
  // peasant takes the directory it is started in as its workspace.
  const from = process.cwd();
  process.chdir(root);
  let ctx;
  try {
    ctx = await build(term, env, { signal, quiet: true, mcp: false });
  } finally {
    process.chdir(from);
  }
  for (const name of ['write', 'edit']) ctx.policy.rememberAllow(name);
  ctx.tools = ctx.tools.filter((t) => TOOLS.includes(t.name));

  const n = { turns: 0, requests: 0, input: 0, cached: 0, output: 0, reasoning: 0, largest: 0, compactions: 0, summaries: 0, rereads: 0 };

  // Counted here and not from the loop's events, which leave out what the
  // compactor spends on its summaries.
  const send = ctx.router.stream.bind(ctx.router);
  ctx.router.stream = async function* counted(request, options) {
    n.requests++;
    if (request.temperature === 0) n.summaries++;
    for await (const ev of send(request, options)) {
      if (ev.type === 'done') {
        const usage = ev.result.usage;
        if (!usage) throw new Error(`${ev.result.provider} reported no token usage, so there is nothing to measure`);
        if (trace && request.temperature === 0) {
          const { content, finishReason, toolCalls } = ev.result;
          trace(`  ${n.turns} asked for notes: ${usage.prompt_tokens} in, ${usage.prompt_tokens_details?.cached_tokens ?? 0} reused, `
            + `${usage.completion_tokens} out, ${finishReason}, ${toolCalls.length} tool calls\n${content.replace(/^/gm, '    > ')}`);
        }
        n.input += usage.prompt_tokens;
        n.cached += usage.prompt_tokens_details?.cached_tokens ?? 0;
        n.output += usage.completion_tokens;
        n.reasoning += usage.completion_tokens_details?.reasoning_tokens ?? 0;
        n.largest = Math.max(n.largest, usage.prompt_tokens);
      }
      yield ev;
    }
  };

  // No PEASANT.md: a personal one would make the figures nobody else's.
  const conversation = new Conversation({ system: systemPrompt({ root }) }).user(task.prompt);
  // Reads of the same part of the same file. After a compaction these are the
  // price of what it took away.
  const seen = new Set();
  const started = Date.now();
  let ended = null;
  try {
    for await (const ev of makeLoop(ctx).run(conversation, { signal })) {
      if (ev.type === 'turn') n.turns = ev.n;
      if (trace) trace(describe(ev, n.turns));
      if (ev.type === 'compacted') n.compactions++;
      if (ev.type === 'tool-start' && ev.name === 'read') {
        const what = JSON.stringify([ev.args?.path, ev.args?.offset ?? 1]);
        if (seen.has(what)) n.rereads++;
        seen.add(what);
      }
      if (ev.type === 'done') ended = ev.reason;
    }
  } catch (e) {
    stop.throwIfAborted();
    // Out of time or refused: still a result, and the files are still checked.
    ended = signal.aborted ? 'timeout' : `error: ${e.message.split('\n')[0]}`;
  }
  return { ...n, ended, seconds: (Date.now() - started) / 1000 };
}

// One line for each thing worth following, null for the rest.
function describe(ev, turn) {
  switch (ev.type) {
    case 'tool-start': return `  ${turn} ${ev.name} ${JSON.stringify(ev.args).slice(0, 160)}`;
    case 'tool-result': return ev.ok ? null : `  ${turn}   failed: ${ev.content.split('\n')[0].slice(0, 160)}`;
    case 'compacted': return `  ${turn} compacted ${ev.before} to ${ev.after}: ${ev.reason ?? 'summary'}`;
    default: return null;
  }
}

function check(name, root) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [
      '--permission', `--allow-fs-read=${root}`, `--allow-fs-read=${HERE}`,
      path.join(HERE, 'run-check.js'), name, root,
    ], { env: {}, cwd: root, timeout: CHECK_TIMEOUT_MS }, (error, stdout, stderr) => {
      if (error?.killed) return resolve([{ name: 'the code never finished', ok: false }]);
      try {
        resolve(JSON.parse(stdout.trim().split('\n').at(-1)));
      } catch {
        reject(new Error(`the check did not run: ${(stderr || error?.message || 'no output').trim().split('\n')[0]}`));
      }
    });
  });
}

export { check };
