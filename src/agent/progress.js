// Whether a run is getting anywhere.
//
// A model hunting for one fact can spend its whole turn limit reading and
// searching, and change nothing. It rarely notices. This counts the turns that
// only looked, so that the loop can tell the model, and then have it ask.
//
// The shell is why this is not simply `tool.mutates`: most of the looking a
// model does is grep and sed through bash, which has to count as mutating for
// the permission policy. A wrong guess here costs a reminder or a later
// question, never a refused edit, so a list of plain commands is enough.

const LOOKING = new Set([
  '[', 'awk', 'basename', 'cat', 'cd', 'cut', 'diff', 'dirname', 'echo', 'file', 'find', 'grep', 'egrep', 'fgrep', 'head',
  'ls', 'nl', 'pwd', 'printf', 'realpath', 'rg', 'sed', 'sort', 'stat', 'strings', 'tail', 'test', 'tr', 'tree', 'true', 'uniq',
  'wc', 'which', 'xargs',
]);
// A loop or a condition looks if what is inside it does.
const SHELL_LEADS = new Set(['do', 'else', 'elif', 'if', 'then', 'until', 'while', '!']);
const SHELL_WORDS = new Set(['done', 'fi', 'for', 'read']);
const LOOKING_GIT = new Set(['blame', 'diff', 'grep', 'log', 'ls-files', 'show', 'status']);

// Does this shell command only look?
export function onlyLooks(command) {
  // Quoted text goes first: a pattern may hold `>`, `;` or `|`.
  const unquoted = String(command).replace(/'[^']*'/g, 'Q').replace(/\\./g, '_');
  // Double quotes do not stop these from running something.
  if (/`|\$\(/.test(unquoted)) return false;
  const bare = unquoted
    .replace(/"[^"]*"/g, 'Q')
    .replace(/\d*>&\d+|&>\s*\/dev\/null|\d*>\s*\/dev\/null/g, ' ');
  if (/>|<</.test(bare)) return false;

  return bare.split(/&&|\|\||[;|\n&]/).every((part) => {
    const words = part.trim().split(/\s+/).filter((w) => !/^\w+=/.test(w));
    while (SHELL_LEADS.has(words[0])) words.shift();
    if (words.length === 0 || words[0] === '' || SHELL_WORDS.has(words[0])) return true;
    const [name, ...rest] = words;
    if (name === 'git') return LOOKING_GIT.has(rest[0]);
    if (!LOOKING.has(name)) return false;
    if (name === 'sed') return !rest.some((w) => /^-[a-zA-Z]*i|^--in-place/.test(w));
    if (name === 'find') return !rest.some((w) => /^-(delete|exec|execdir|ok|okdir|fprint)/.test(w));
    if (name === 'xargs') return rest.every((w) => w.startsWith('-') || /^\d+$/.test(w) || LOOKING.has(w) || !/^[a-z]+$/.test(w));
    return true;
  });
}

// Added to the last result of a turn, which is where the model looks next. Not
// a user message: that would become the task when the conversation is compacted.
export const reminder = (turns) => `\n\n[peasant: ${turns} turns have only read or searched. Say in one sentence what you are `
  + 'looking for. If you know enough, act on it now. If only the user can settle it, or it is not worth more searching, '
  + 'stop and reply with QUESTION: and what you need to know.]';

export const mustAsk = (turns) => `\n\n[peasant: ${turns} turns have only read or searched, so searching stops here. `
  + 'If you know enough, act on it now. If the task was only to find something out and you have it, reply with ANSWER: and the '
  + 'answer. Otherwise reply with QUESTION: and, for the user, what you are looking for, where you have looked, and two or '
  + 'three ways to go on.]';

export const REFUSED = 'not run: searching has stopped. Act on what you know, or reply with QUESTION: or ANSWER: as asked above.';

// What the model's reply was, once it has been reminded or told to ask. An
// unmarked reply to being told to ask counts as a question: a run that was lost
// must not be reported as finished.
export function readReply(content, { asking }) {
  const marked = /^[\s*_#]*(QUESTION|ANSWER)[\s*_]*:[\s*_]*/.exec(content);
  const text = marked ? content.slice(marked[0].length) : content;
  return { question: marked ? marked[1] === 'QUESTION' : asking, text };
}

// For a model that will not ask, asked in its place.
export function questionFor(looked) {
  const last = looked.slice(-3).map((x) => `  ${String(x).split('\n')[0].slice(0, 100)}`);
  return `This run kept searching and changed nothing. The last things it looked at were:\n${last.join('\n')}\n`
    + 'What should it use, or where should it look? You can also tell it to go on searching, or to do without.';
}

export class Progress {
  #turns = 0;
  #seen = new Set();
  #looked = [];

  // Turns since the last one that got somewhere.
  get turns() { return this.#turns; }

  // What was looked at in those turns, latest last.
  get looked() { return [...this.#looked]; }

  static isLook(tool, args) {
    if (!tool) return true;
    if (tool.name === 'bash') return onlyLooks(args?.command ?? '');
    return !tool.mutates;
  }

  // `calls` is what one turn did: [{ tool, args, ok, content }]. Returns the
  // number of turns since the last that got somewhere.
  turn(calls) {
    let moved = false;
    for (const { tool, args, ok, content } of calls) {
      if (Progress.isLook(tool, args)) {
        this.#looked.push(args?.command ?? args?.pattern ?? args?.path ?? tool?.name ?? 'an unknown tool');
        continue;
      }
      // The same thing again, or the same failure from something else, is not
      // progress. A first failure is: something was learnt.
      const outcome = JSON.stringify([tool.name, ok ? args : null, content]);
      if (!this.#seen.has(outcome)) moved = true;
      this.#seen.add(outcome);
    }
    if (moved) {
      this.#turns = 0;
      this.#looked = [];
    } else {
      this.#turns++;
    }
    return this.#turns;
  }
}
