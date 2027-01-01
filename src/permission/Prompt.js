// Asking, and what to do when there is nobody to ask.
//
// The failure this is shaped around: a non-interactive run -- piped, in CI, in
// a script -- reaching a mutating tool with mode `ask`. There is no terminal,
// so the question cannot be put. Hanging forever is the worst answer, silently
// allowing is the second worst. It refuses, and says which flag would have
// permitted it.

import { DECISION } from './Policy.js';
import { renderEdit, renderWrite } from '../ui/Diff.js';

export class Prompt {
  #terminal;
  #input;
  #interactive;
  #chooser;

  // `choose`, when given, answers in place of the keyboard: it is called with
  // { question, choices, signal } and resolves to one of the choices.
  constructor({ terminal, input = process.stdin, choose = null } = {}) {
    this.#terminal = terminal;
    this.#input = input;
    this.#chooser = choose;
    this.#interactive = choose !== null || Boolean(input.isTTY);
  }

  get interactive() { return this.#interactive; }

  // Returns { decision, remember, answers }. `remember` says whether "always"
  // was the answer for this tool. `answers` are the broad questions answered
  // on the way, each { scope, name, allow }, for the policy to record.
  //
  // `questions` are those broad questions, broadest first -- for an MCP tool,
  // "every MCP tool?" and then "every tool from this server?", less whichever
  // were answered before. A yes to one allows the call and stops there; a no
  // moves on to the next, and finally to the call itself.
  async ask(tool, args, questions = [], { signal } = {}) {
    const term = this.#terminal;

    if (!this.#interactive) {
      return {
        decision: DECISION.deny,
        remember: false,
        answers: [],
        reason:
          `cannot ask permission to run ${tool.name}: no terminal attached. `
          + 'Re-run with --allow-all, or set PEASANT_PERMISSION_MODE=allow, if that is what you intend.',
      };
    }

    term.endLine();
    term.line(term.paint(`  ${tool.name}`, 'bold', 'yellow'));
    for (const line of preview(term, tool, args)) term.line(`    ${line}`);
    term.line('');

    const answers = [];
    for (const q of questions) {
      const choice = await this.#choose(term.paint(`  ${BROAD[q.scope](q.name)} [y]es / [n]o: `, 'yellow'), BROAD_KEYS, signal);
      // Getting out of the question is refusing the call, not answering it.
      if (choice === 'cancel') return { decision: DECISION.deny, remember: false, answers, reason: 'the user declined' };
      const allow = choice === 'allow';
      answers.push({ ...q, allow });
      if (allow) return { decision: DECISION.allow, remember: false, answers };
    }

    const question = tool.server
      ? `  allow this call? [y]es / [n]o / [a]lways for ${tool.name}: `
      : '  allow? [y]es / [n]o / [a]lways: ';
    const choice = await this.#choose(term.paint(question, 'yellow'), KEYS, signal);

    if (choice === 'always') return { decision: DECISION.allow, remember: true, answers };
    if (choice === 'allow') return { decision: DECISION.allow, remember: false, answers };
    return { decision: DECISION.deny, remember: false, answers, reason: 'the user declined' };
  }

  // Whether to start a server that this project's own configuration defines.
  // true, false, or null when it was not answered: no terminal, or a way out.
  //
  // Everything the project supplied is shown, escaped, so that a control
  // character in it cannot redraw the question being asked.
  async approveServer({ name, file, definition, supplied }, { signal } = {}) {
    if (!this.#interactive) return null;
    const term = this.#terminal;
    const show = (label, value) => term.line(`    ${term.paint(label, 'grey')} ${visible(value)}`);

    term.endLine();
    term.line(term.paint(`  this project wants to start an MCP server: ${visible(name)}`, 'bold', 'yellow'));
    term.line(term.paint(`    from ${file}`, 'grey'));
    if (definition.command) show('runs', [definition.command, ...(definition.args ?? [])]);
    if (definition.url) show('connects to', definition.url);
    for (const [key, value] of Object.entries(supplied)) {
      if (!['command', 'args', 'url', '_comment'].includes(key)) show(key, value);
    }

    const choice = await this.#choose(
      term.paint('  start it, now and in later sessions here? [y]es / [n]o: ', 'yellow'), BROAD_KEYS, signal);
    return choice === 'cancel' ? null : choice === 'allow';
  }

  // Writes the question, waits for a key that means something, and echoes what
  // it understood. A key that means nothing is ignored rather than treated as a
  // refusal: with no Enter to correct a slip, a stray keystroke denying the
  // tool would be a bad trade, and an arrow key is not an answer.
  async #choose(question, keys, signal) {
    const term = this.#terminal;
    term.write(question);

    for (;;) {
      const choice = this.#chooser
        ? await this.#chooser({ question, choices: [...new Set(Object.values(keys))], signal })
        : interpret(await this.#readKey(signal), keys);
      if (!choice) continue;
      // Nothing else echoes -- see #readKey -- so the feedback is written here,
      // once. The word rather than the letter, because `y` alone at the end of
      // that line does not read as an answer to it.
      term.write(`${ECHO[choice]}\n`);
      return choice;
    }
  }

  // One keypress, from the raw stream, with readline moved out of the way.
  //
  // Not `rl.question`, and not a readline interface of its own. The REPL's
  // interface owns stdin for the whole session and is still attached while a
  // turn runs, which is exactly when permission is asked. Two ways of coping
  // were measured under a pty on 2026-09-15:
  //
  //   pause    `rl.pause()` does *not* stop readline handling the key. It
  //            echoed it and kept it in its line buffer, so answering `y` here
  //            turned the user's next input `second` into `secondy`.
  //   detach   readline's keypress listeners removed for the duration and put
  //            back after. Nothing echoes, nothing is buffered, and the next
  //            line reads clean.
  //
  // So: detach. It also removes the original double-echo at the root, because
  // there is no longer a second interface to be a second listener.
  //
  // This assumes whatever else is listening is listening to the *same* stream,
  // which for stdin it is.
  #readKey(signal) {
    const input = this.#input;
    signal?.throwIfAborted();

    return new Promise((resolve, reject) => {
      const saved = input.listeners('keypress');
      input.removeAllListeners('keypress');

      const wasRaw = Boolean(input.isRaw);
      const wasFlowing = input.readableFlowing;
      input.setRawMode?.(true);
      input.resume();

      const cleanup = () => {
        input.removeListener('data', onData);
        signal?.removeEventListener('abort', onAbort);
        input.setRawMode?.(wasRaw);
        // Put readline back exactly as it was found. If there was none -- as in
        // `peasant run` -- this restores nothing, which is correct.
        for (const listener of saved) input.on('keypress', listener);
        if (wasFlowing !== true && saved.length === 0) input.pause?.();
      };
      const onData = (chunk) => {
        cleanup();
        resolve(chunk.toString('utf8'));
      };
      const onAbort = () => {
        cleanup();
        reject(signal.reason);
      };

      input.on('data', onData);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

}

// What each key means. Enter is yes, because the question is asked on a tool the
// model has already decided to run and the common answer is agreement.
// Ctrl-C, Ctrl-D and a lone Escape are all refusals: every one of them is a
// person trying to get out of something.
const KEYS = Object.freeze({
  y: 'allow', Y: 'allow', '\r': 'allow', '\n': 'allow',
  n: 'deny', N: 'deny',
  a: 'always', A: 'always',
  '\u0003': 'deny', '\u0004': 'deny', '\u001b': 'deny',
});

// The broad questions take a deliberate y or n and nothing else. Enter is not
// yes here: one stray Enter granting every MCP tool from now on is far too
// much to hang on a key pressed by habit. And Ctrl-C, Ctrl-D and Escape are
// not "no", which would be recorded and move on to the next question -- they
// abandon the call.
const BROAD_KEYS = Object.freeze({
  y: 'allow', Y: 'allow',
  n: 'deny', N: 'deny',
  '\u0003': 'cancel', '\u0004': 'cancel', '\u001b': 'cancel',
});

const BROAD = Object.freeze({
  mcp: () => 'allow every MCP tool, from every server, in this workspace from now on?',
  server: (name) => `allow every tool from ${name} in this workspace from now on?`,
});

const ECHO = Object.freeze({ allow: 'yes', deny: 'no', always: 'always', cancel: 'cancelled' });

// JSON escapes the C0 controls but not DEL, the C1 controls or the invisible
// and direction-changing characters, any of which can disguise a command.
function visible(value) {
  return JSON.stringify(value).replace(/[\u007f-\u009f\p{Cf}\u2028\u2029]/gu,
    (c) => `\\u{${c.codePointAt(0).toString(16)}}`);
}

// The first character of a chunk, when it means something. Null for everything
// else, including an escape *sequence* -- an arrow key arrives as `\u001b[A`,
// and reading its first character as a lone Escape would turn a cursor key into
// a refusal.
export function interpret(chunk, keys = KEYS) {
  if (typeof chunk !== 'string' || chunk === '') return null;
  if (chunk[0] === '\u001b' && chunk.length > 1) return null;
  return keys[chunk[0]] ?? null;
}

// What will happen, shown the way a person can check it. `edit` and `write`
// get a real diff, because "is this the right change" is not a question anyone
// can answer from a JSON blob -- and an approval prompt nobody reads properly
// is worse than no prompt at all.
export function preview(terminal, tool, args) {
  switch (tool.name) {
    case 'edit':
      return renderEdit(terminal, {
        path: args.path, old: args.old, replacement: args.new, all: args.all,
      });
    case 'write':
      return renderWrite(terminal, { path: args.path, content: args.content });
    default:
      return describe(tool.name, args).map((line) => terminal.paint(line, 'grey'));
  }
}

// A single line naming the action, for the running display rather than the
// prompt. The full argument JSON is unreadable at a glance and hides the one
// field that matters.
//
// Takes a name rather than a tool, because its only caller outside this file
// has an event rather than a tool and was passing `{ name }` to satisfy the
// signature -- a seam that would break the moment this needed anything else.
export function describe(name, args) {
  switch (name) {
    case 'bash':
      return [args.command];
    case 'write':
      return [`write ${args.path}`, `${String(args.content ?? '').split('\n').length} lines`];
    case 'edit': {
      const old = String(args.old ?? '');
      const now = String(args.new ?? '');
      return [
        `edit ${args.path}${args.all ? ' (all occurrences)' : ''}`,
        `- ${firstLine(old)}`,
        `+ ${firstLine(now)}`,
      ];
    }
    default:
      return [JSON.stringify(args)];
  }
}

function firstLine(s) {
  const [first, ...rest] = s.split('\n');
  const shown = first.length > 70 ? `${first.slice(0, 70)}...` : first;
  return rest.length > 0 ? `${shown} (+${rest.length} more lines)` : shown;
}
