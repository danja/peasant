// Running the agent loop and printing it. Shared by `run` and the interactive
// session -- the only difference between them is who supplies the task and
// whether the conversation survives afterwards.

import { Loop } from '../agent/Loop.js';
import { TOOLS } from '../tools/registry.js';
import { EventPrinter } from './EventPrinter.js';

// The events after which the conversation may have grown. Not every event: saving
// copies the message list, and text arrives a token at a time.
const SAVE_AFTER = new Set(['compacted', 'tool-start', 'tool-result']);

export function makeLoop({ router, policy, prompt, root, budget, compactor, estimator, tools, prepareTools, prefs }) {
  return new Loop({
    router,
    // MCP tools are indistinguishable from built-in ones by the time they get
    // here, which is the point of the adapter.
    tools: tools ?? TOOLS, prepareTools,
    policy, prompt, root, budget, compactor, estimator, maxTurns: prefs?.maxTurns,
    remindAfter: prefs?.remindAfter, askAfter: prefs?.askAfter,
    maxToolResultChars: prefs?.maxToolResultChars,
  });
}

// `adopt` is called with the conversation each time compaction replaces it. The
// return value cannot do that job: an interrupt or an error means there is none,
// and the caller would save the conversation as it stood before compaction,
// losing every step since.
//
// `save` is called with the conversation at every step, not once at the end: a
// task can run for an hour, and a process that is killed runs no `finally`.
export async function runTurn(term, loop, conversation, { signal, router, onEvent, adopt, save }) {
  const printer = new EventPrinter(term);
  let last = null;
  let live = conversation;
  save?.(live);

  try {
    for await (const ev of loop.run(conversation, { signal })) {
      if (ev.type === 'compacted') { live = ev.conversation; adopt?.(live); }
      // Before a tool runs as well as after, so the call that was under way when
      // the process died is on record.
      if (SAVE_AFTER.has(ev.type)) save?.(live);
      printer.handle(ev);
      onEvent?.(ev);
      if (ev.type === 'done') last = ev;
    }
  } finally {
    // An interrupt mid-turn can leave tool calls unanswered, and a conversation
    // in that state refuses every later message. Without this, one Ctrl-C would
    // cost the whole session instead of one request.
    const abandoned = live.abandonPending();
    save?.(live);
    if (abandoned > 0) {
      term.endLine();
      term.line(term.paint(`  ${abandoned} tool call${abandoned === 1 ? '' : 's'} abandoned`, 'grey'));
    }
  }

  term.line(printer.summary({
    model: last?.result?.model ?? null,
    reason: last?.reason ?? null,
    turns: last?.turns ?? null,
  }));

  for (const [name, why] of router.retired) {
    term.error(term.paint(`  ${name} withdrawn for this session: ${why}`, 'yellow'));
  }

  return { done: last, conversation: live };
}
