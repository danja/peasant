// One task, non-interactively, with tools. What you reach for in a script.

import { Conversation } from '../agent/Conversation.js';
import { systemPrompt } from '../agent/prompt.js';
import { build, assertCanAsk } from './context.js';
import { makeLoop, runTurn } from './agent.js';
import { Store } from '../session/Store.js';
import { closeServers } from '../mcp/connect.js';

export async function run(term, env, task, { allowAll, readOnly, signal, event, selected }) {
  if (task.trim() === '') {
    term.error('nothing to do. Try: peasant run "add a --version flag"');
    return { status: 'usage', exit_code: 64 };
  }

  const ctx = await build(term, env, { allowAll, readOnly, signal, selected, mcp: !readOnly });
  try {
    return await runTask(term, ctx, env, task, { readOnly, signal, event });
  } finally {
    await closeServers(ctx.mcpClients);
    await ctx.closeResources?.();
  }
}

async function runTask(term, ctx, env, task, { readOnly, signal, event }) {
  signal?.throwIfAborted();
  if (!assertCanAsk(term, ctx.policy, ctx.prompt)) return { status: 'usage', exit_code: 64 };

  const loop = makeLoop(ctx);
  const conversation = new Conversation({
    system: systemPrompt({ root: ctx.root, context: ctx.context, mcpTools: ctx.mcpTools, services: ctx.services, readOnly }),
  }).user(task);

  // Recorded like an interactive session. A long task that fails halfway is
  // worth resuming rather than starting again, and it cost real tokens to get
  // that far.
  const record = Store.open({ env }).create({ root: ctx.root, keep: ctx.prefs.keepSessions });
  record.sync(conversation.messages, 0);
  record.turn(1);
  term.line(term.paint(`  session ${record.id}`, 'grey'));
  event?.('run.session', { session: record.id });

  let outcome;
  let final = conversation;
  try {
    outcome = await runTurn(term, loop, conversation, {
      signal, router: ctx.router, adopt: (shorter) => { final = shorter; },
      onEvent: event && ((ev) => {
        if (ev.type === 'turn') event('turn', { number: ev.n });
        if (ev.type === 'provider') event('provider', { name: ev.name });
        if (ev.type === 'tool-start') event('tool.started', { name: ev.name });
        if (ev.type === 'tool-result') event('tool.completed', { name: ev.name, ok: ev.ok });
      }),
    });
  } finally {
    // Whatever happened, including an interrupt, what was reached is kept.
    record.restrict(final);
    record.reset(final.messages, { reason: 'final' });
  }
  signal?.throwIfAborted();
  if (outcome.done?.reason === 'finished') {
    return { status: 'done', exit_code: 0, answer: outcome.done.result.content };
  }
  // Nobody is here to answer, so the run ends rather than spending the rest of
  // its turns. The session can be resumed with the answer.
  if (outcome.done?.reason === 'question') {
    term.line(term.paint(`  waiting for an answer: peasant --resume ${record.id}`, 'yellow'));
    return { status: 'question', exit_code: 3, question: outcome.done.question };
  }
  if (outcome.done?.reason === 'cut off') return { status: 'cut_off', exit_code: 2 };
  return outcome.done?.reason === 'turn limit'
    ? { status: 'turn_limit', exit_code: 2 }
    : { status: 'empty_reply', exit_code: 1 };
}
