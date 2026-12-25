import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ContextBudget, KEEP_RECENT } from '../../src/agent/ContextBudget.js';
import { Compactor } from '../../src/agent/Compactor.js';
import { elide, elisionOrder, shortenArguments } from '../../src/agent/elide.js';
import { Conversation } from '../../src/agent/Conversation.js';
import { TokenEstimator } from '../../src/agent/TokenEstimator.js';
import { Router } from '../../src/provider/Router.js';
import { ProviderClient } from '../../src/provider/Client.js';
import { defineProfile } from '../../src/provider/profiles/generic.js';
import { FakeProvider, frameChunks } from './lib/FakeProvider.js';

const profile = defineProfile({
  name: 'fake', baseUrl: 'https://fake.invalid/v1',
  keyVar: 'F_API_KEY', baseUrlVar: 'F_BASE_URL', modelVar: 'F_MODEL',
  rateLimit: {
    limitTokens: 'x-ratelimit-limit-tokens',
    remainingTokens: 'x-ratelimit-remaining-tokens',
    resetTokens: 'x-ratelimit-reset-tokens',
    resetFormat: 'duration',
  },
});

function clientWith({ limitTokens = null, contextWindow = null } = {}) {
  const c = new ProviderClient({
    profile, name: 'fake', key: 'k', baseUrl: 'https://fake.invalid/v1',
    model: 'm', extraHeaders: {}, extraBody: {}, contextWindow,
  });
  if (limitTokens !== null) {
    c.limiter.observe({
      'x-ratelimit-limit-tokens': String(limitTokens),
      'x-ratelimit-remaining-tokens': String(limitTokens),
      'x-ratelimit-reset-tokens': '60s',
    });
  }
  return c;
}

const budget = () => new ContextBudget({ estimator: new TokenEstimator() });

// --- the limit --------------------------------------------------------------

test('the smaller of the window and the rate limit wins', () => {
  const b = budget();
  assert.equal(b.limitFor(clientWith({ limitTokens: 8000, contextWindow: 131072 })), 8000,
    'a conversation that fits the window perfectly can still be unsendable');
  assert.equal(b.limitFor(clientWith({ limitTokens: 200000, contextWindow: 8192 })), 8192);
  assert.equal(b.limitFor(clientWith({ contextWindow: 4096 })), 4096);
});

test('the rate limit binds, not only the context window', () => {
  // The assumption a harness usually makes is that the window is the
  // constraint. On these tiers it is not: 8,000 tokens a minute against a
  // window many times that, so a conversation that fits perfectly can still be
  // unsendable.
  const b = budget();
  assert.equal(b.limitFor(clientWith({ limitTokens: 8000 })), 8000);
});

test('unknown is not the same as none', () => {
  // Most providers publish nothing. Refusing to send anything to one that has
  // told us nothing would make it permanently useless.
  const b = budget();
  const c = clientWith();
  assert.equal(b.limitFor(c), null);
  assert.equal(b.fits(new Conversation().user('hi'), [], c).fits, true);
  assert.equal(b.shouldCompact(new Conversation().user('hi'), [], c), false);
});

test('a request that exceeds the limit does not fit', () => {
  const b = budget();
  const c = clientWith({ limitTokens: 200 });
  const small = new Conversation().user('hello');
  const large = new Conversation().user('x'.repeat(20000));
  assert.equal(b.fits(small, [], c).fits, true);
  assert.equal(b.fits(large, [], c).fits, false);
});

test('compaction triggers on a fraction of the limit', () => {
  const b = new ContextBudget({ estimator: new TokenEstimator(), compactAt: 0.5 });
  const c = clientWith({ limitTokens: 1000 });
  const small = new Conversation().user('hi');
  assert.equal(b.shouldCompact(small, [], c), false);
  const big = new Conversation().user('word '.repeat(700));
  assert.equal(b.shouldCompact(big, [], c), true);
});

// --- safe boundaries --------------------------------------------------------

test('a boundary never separates a tool call from its answers', () => {
  // Cutting between them leaves either an unanswered call or an answer to
  // nothing, and providers reject both.
  const messages = [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', function: { name: 'read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'result' },
    { role: 'assistant', content: 'done' },
  ];
  // Before the call is safe: the pair stays whole. Refusing that meant one long
  // task, which is nothing but such pairs, had nowhere to be cut.
  assert.equal(ContextBudget.safeBoundary(messages, 1), 1);
  // Between the call and its answer is not, so it walks forward.
  assert.equal(ContextBudget.safeBoundary(messages, 2), 3);
  assert.equal(ContextBudget.safeBoundary(messages, 0), 0);
});

test('a boundary past the end is the end', () => {
  assert.equal(ContextBudget.safeBoundary([{ role: 'user', content: 'a' }], 5), 1);
});

test('split keeps the system message out of the summary', () => {
  const messages = [
    { role: 'system', content: 'instructions' },
    ...Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` })),
  ];
  const { system, older, recent } = ContextBudget.split(messages, { keepRecent: 4 });
  assert.deepEqual(system, [messages[0]]);
  assert.equal(older.length + recent.length, 10);
  assert.equal(recent.length, 4);
  assert.ok(!older.some((m) => m.role === 'system'), 'the system message is the instructions, not history');
});

test('split does nothing to a short conversation', () => {
  const messages = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }];
  const { older, recent } = ContextBudget.split(messages);
  assert.deepEqual(older, []);
  assert.equal(recent.length, 2);
});

test('split respects the tool-call unit when choosing where to cut', () => {
  const messages = [
    { role: 'user', content: 'old' },
    { role: 'user', content: 'older' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', function: { name: 'read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'r' },
    { role: 'assistant', content: 'x' },
    { role: 'user', content: 'recent' },
  ];
  const { older, recent } = ContextBudget.split(messages, { keepRecent: 3 });
  // Cutting at length-3 would land on the tool message; it must walk forward.
  assert.ok(recent[0].role !== 'tool', 'a tool answer cannot start a conversation');
  assert.ok(!(older.at(-1)?.role === 'assistant' && older.at(-1)?.tool_calls),
    'an unanswered call cannot end one');
});

// --- compaction -------------------------------------------------------------

async function compactorWith(t, summary) {
  const fake = await new FakeProvider().start();
  t.after(() => fake.stop());
  const client = new ProviderClient({
    profile, name: 'fake', key: 'k', baseUrl: fake.baseUrl, model: 'm', extraHeaders: {}, extraBody: {},
  });
  const router = new Router([client], { sleep: async () => {} });
  if (summary !== undefined) {
    fake.respond({ sse: frameChunks([{ choices: [{ index: 0, delta: { content: summary }, finish_reason: 'stop' }] }]) });
  }
  return { fake, compactor: new Compactor({ router, estimator: new TokenEstimator() }) };
}

function longConversation() {
  const c = new Conversation({ system: 'be helpful' });
  for (let i = 0; i < 8; i++) {
    c.user(`question ${i} `.repeat(40));
    c.assistant({ content: `answer ${i} `.repeat(40) });
  }
  return c;
}

test('compaction replaces the older half and keeps the recent exchange', async (t) => {
  const { compactor } = await compactorWith(t, 'Notes: user asked about src/a.js; add() was changed.');
  const original = longConversation();
  const { conversation, compacted, saved } = await compactor.compact(original);

  assert.equal(compacted, true);
  assert.ok(saved > 0, `compaction saved ${saved} tokens`);
  assert.equal(conversation.messages[0].role, 'system', 'the instructions survive');
  assert.match(conversation.messages[1].content, /Notes from earlier/);
  assert.match(conversation.messages[1].content, /src\/a\.js/);

  // The most recent exchange is what the model is working from, so it stays.
  const last = original.messages.at(-1);
  assert.deepEqual(conversation.messages.at(-1), last);
});

test('compaction sends no tools -- they are the biggest item and no use here', async (t) => {
  const { fake, compactor } = await compactorWith(t, 'notes');
  await compactor.compact(longConversation());
  assert.equal(fake.lastRequest.body.tools, undefined);
});

test('a conversation too big to send is reduced even when none of it is old', async (t) => {
  // The bug this pins, reported from a real session that got stuck repeating
  // "no provider can serve a request of about 9057 tokens":
  //
  // three file reads make a conversation that does not fit, and `split` keeps
  // the last six messages, so `older` is empty and there is no transcript to
  // summarise. compact() returned early on that, the oversized request went out
  // anyway, the router refused it, and retrying reproduced it exactly. For ever.
  const { compactor } = await compactorWith(t);
  const estimator = new TokenEstimator();

  const c = new Conversation({ system: 's' });
  c.user('read the big file');
  c.assistant({ content: '', toolCalls: [{ id: 'c1', name: 'read', arguments: '{}' }] });
  c.toolResult('c1', `src/big.js (900 lines)\n${'const x = 1;\n'.repeat(2000)}`);

  const { older } = ContextBudget.split(c.messages);
  assert.equal(older.length, 0, 'the premise: nothing is old enough to summarise');

  const result = await compactor.compact(c, {
    canAfford: () => false,
    targetFits: (m) => estimator.estimate({ messages: m }) <= 8000,
  });

  assert.equal(result.compacted, true, 'it must still reduce');
  assert.equal(result.mechanical, true, 'and without a request it cannot afford');
  assert.ok(result.after < result.before, `${result.before} -> ${result.after}`);
  assert.deepEqual(result.conversation.pendingToolCalls, [], 'and the result is sendable');
});

test('a recent tool result is elided rather than left alone for being recent', async (t) => {
  // The message that makes a conversation unsendable is often the one just
  // read. Refusing to touch it because it is recent leaves nothing to do.
  const { compactor } = await compactorWith(t);
  const c = new Conversation({ system: 's' });
  c.user('read it');
  c.assistant({ content: '', toolCalls: [{ id: 'c1', name: 'read', arguments: '{}' }] });
  c.toolResult('c1', `src/big.js (900 lines)\n${'x'.repeat(30000)}`);

  const result = await compactor.compact(c, { canAfford: () => false, targetFits: () => false });
  const tool = result.conversation.messages.find((m) => m.role === 'tool');
  assert.match(tool.content, /^src\/big\.js \(900 lines\)/, 'the first line is the gist and survives');
  assert.match(tool.content, /elided by compaction/, 'and the rest is honestly accounted for');
});

test('a conversation that fits is still left alone', async (t) => {
  // The early return is right when there is genuinely nothing to do; it was
  // only wrong when the conversation did not fit.
  const { compactor } = await compactorWith(t);
  const c = new Conversation({ system: 's' }).user('hi');
  const result = await compactor.compact(c, { targetFits: () => true });
  assert.equal(result.compacted, false);
  assert.equal(result.quiet, true);
  assert.equal(result.conversation, c);
});

test('a short conversation is left alone', async (t) => {
  const { compactor } = await compactorWith(t);
  const c = new Conversation({ system: 's' }).user('hi');
  const result = await compactor.compact(c);
  assert.equal(result.compacted, false);
  assert.equal(result.conversation, c, 'the original is returned unchanged');
});

test('a failed summary leaves the conversation alone rather than losing it', async (t) => {
  // Not compacting is a worse conversation; losing it is a worse afternoon.
  const fake = await new FakeProvider().start();
  t.after(() => fake.stop());
  const client = new ProviderClient({
    profile, name: 'fake', key: 'k', baseUrl: fake.baseUrl, model: 'm', extraHeaders: {}, extraBody: {},
  });
  const compactor = new Compactor({
    router: new Router([client], { sleep: async () => {} }),
    estimator: new TokenEstimator(),
  });
  fake.respond({ status: 500, json: { error: { message: 'boom' } } });

  const original = longConversation();
  const result = await compactor.compact(original);
  assert.equal(result.compacted, false);
  assert.match(result.reason, /summary failed/);
  assert.equal(result.conversation, original);
});

test('a summary larger than what it replaced is refused', async (t) => {
  // It happened live: three short messages became four hundred words of notes
  // and the conversation grew from 1,248 tokens to 1,358. The model writes to
  // the length it was asked for, not the length of its input.
  const { compactor } = await compactorWith(t, 'notes '.repeat(2000));
  const c = new Conversation({ system: 's' });
  for (let i = 0; i < 8; i++) { c.user(`q${i}`); c.assistant({ content: `a${i}` }); }

  const result = await compactor.compact(c, { targetFits: () => true });
  if (result.compacted) {
    assert.ok(result.after < result.before, `compaction must never grow the conversation: ${result.before} -> ${result.after}`);
    assert.equal(result.mechanical, true, 'it should have fallen back');
  } else {
    assert.match(result.reason, /larger than what it replaced|nothing left to remove/);
  }
});

test('nothing old enough to summarise is reported quietly', async (t) => {
  // It is the normal state a turn after compacting, not a problem worth a line
  // of output on every turn.
  const { compactor } = await compactorWith(t);
  const c = new Conversation({ system: 's' }).user('hi');
  const result = await compactor.compact(c);
  assert.equal(result.compacted, false);
  assert.equal(result.quiet, true);
});

test('an empty summary is refused rather than accepted', async (t) => {
  const { compactor } = await compactorWith(t, '');
  const result = await compactor.compact(longConversation());
  assert.equal(result.compacted, false);
  assert.match(result.reason, /empty summary/);
});

test('the compacted conversation is still valid to send', async (t) => {
  // The invariant that matters: no unanswered tool calls, no orphan answers.
  const { compactor } = await compactorWith(t, 'notes');
  const c = new Conversation({ system: 's' });
  for (let i = 0; i < 4; i++) {
    c.user(`ask ${i}`);
    c.assistant({ content: '', toolCalls: [{ id: `c${i}`, name: 'read', arguments: '{}' }] });
    c.toolResult(`c${i}`, 'x'.repeat(500));
  }
  c.user('and finally');

  const { conversation, compacted } = await compactor.compact(c);
  assert.equal(compacted, true);
  assert.deepEqual(conversation.pendingToolCalls, []);
  for (let i = 0; i < conversation.messages.length; i++) {
    const m = conversation.messages[i];
    if (m.role !== 'tool') continue;
    const previous = conversation.messages[i - 1];
    const answersACall = previous?.tool_calls?.some((call) => call.id === m.tool_call_id)
      || previous?.role === 'tool';
    assert.ok(answersACall, `message ${i} answers no call`);
  }
});

test('mechanical compaction cuts into the recent window when it has to', async (t) => {
  // On a small budget the tool schemas can cost more than the whole recent
  // window, and then keeping six messages is not a policy but a guarantee of
  // failure. The last message is the floor: it is the question being asked.
  const { compactor } = await compactorWith(t);
  const c = new Conversation({ system: 's' });
  for (let i = 0; i < 6; i++) {
    c.user(`question ${i} `.repeat(50));
    c.assistant({ content: `answer ${i} `.repeat(50) });
  }

  let budgetLeft = 200;
  const result = await compactor.compact(c, {
    canAfford: () => false,                       // no summary is affordable
    targetFits: (messages) => new TokenEstimator().estimate({ messages }) <= budgetLeft,
  });

  assert.equal(result.compacted, true);
  assert.equal(result.mechanical, true);
  assert.ok(result.conversation.length < c.length);
  assert.equal(result.conversation.messages[0].role, 'system', 'the instructions always survive');
  assert.match(result.conversation.messages[1].content, /earlier messages dropped/);
  // Whatever else goes, the last thing said survives.
  assert.deepEqual(result.conversation.messages.at(-1), c.messages.at(-1));
});

test('mechanical compaction always terminates, even on an impossible budget', async (t) => {
  const { compactor } = await compactorWith(t);
  const c = new Conversation({ system: 's' });
  for (let i = 0; i < 6; i++) { c.user(`q${i}`); c.assistant({ content: `a${i}` }); }

  const result = await compactor.compact(c, {
    canAfford: () => false,
    targetFits: () => false, // nothing will ever fit
  });
  // It stops at the floor rather than looping or emptying the conversation.
  assert.ok(result.conversation.messages.length >= 1);
});

test('elided tool results keep their first line', async (t) => {
  const { compactor } = await compactorWith(t);
  const c = new Conversation({ system: 's' });
  for (let i = 0; i < 5; i++) {
    c.user(`ask ${i}`);
    c.assistant({ content: '', toolCalls: [{ id: `c${i}`, name: 'read', arguments: '{}' }] });
    c.toolResult(`c${i}`, `src/file${i}.js (200 lines)\n${'x'.repeat(3000)}`);
  }
  c.user('now what');

  const result = await compactor.compact(c, { canAfford: () => false, targetFits: () => true });
  assert.equal(result.compacted, true);
  const elided = result.conversation.messages.filter((m) => m.role === 'tool' && /elided/.test(m.content));
  assert.ok(elided.length > 0, 'old tool results should be elided');
  assert.match(elided[0].content, /^src\/file\d\.js \(200 lines\)/, 'the first line is the gist and survives');
});

// --- one long task ----------------------------------------------------------
//
// A single request followed by nothing but tool calls. keepRecent used to keep
// none of it, and the request itself was summarised away.

const REQUEST = 'rename foo to bar everywhere, and keep the public API';

function longTask(steps = 14, { calls = 1, lines = 300, tool = 'read' } = {}) {
  const c = new Conversation({ system: 's' }).user(REQUEST);
  for (let i = 0; i < steps; i++) {
    const ids = Array.from({ length: calls }, (_, j) => `c${i}_${j}`);
    const body = `const line = ${i};\n`.repeat(lines);
    c.assistant({ toolCalls: ids.map((id) => ({
      id, name: tool, arguments: JSON.stringify({ path: `f${i}.js`, ...(tool === 'write' ? { content: body } : {}) }),
    })) });
    for (const id of ids) c.toolResult(id, tool === 'write' ? 'ok' : `f${i}.js (${lines} lines)\n${body}`);
  }
  return c;
}

// Every answer follows its call and every call is answered.
function assertSendable(messages) {
  let open = new Set();
  for (const m of messages) {
    if (m.role === 'tool') { assert.ok(open.delete(m.tool_call_id), 'an answer to nothing'); continue; }
    assert.equal(open.size, 0, 'an unanswered call');
    open = new Set((m.tool_calls ?? []).map((call) => call.id));
  }
  assert.equal(open.size, 0, 'an unanswered call at the end');
}

test('one long task keeps its request word for word, and its latest steps', async (t) => {
  const { compactor } = await compactorWith(t, 'notes');
  const c = longTask();
  const { conversation, compacted } = await compactor.compact(c);
  assert.equal(compacted, true);
  assert.ok(conversation.messages.some((m) => m.role === 'user' && m.content === REQUEST));
  assert.deepEqual(conversation.messages.slice(-KEEP_RECENT), c.messages.slice(-KEEP_RECENT));
  assertSendable(conversation.messages);
});

test('compacting the same task again still keeps the request, once', async (t) => {
  const { fake, compactor } = await compactorWith(t, 'first notes');
  const { conversation } = await compactor.compact(longTask());
  for (let i = 0; i < 8; i++) {
    conversation.assistant({ toolCalls: [{ id: `n${i}`, name: 'read', arguments: '{}' }] });
    conversation.toolResult(`n${i}`, 'const more = 1;\n'.repeat(300));
  }
  fake.respond({ sse: frameChunks([{ choices: [{ index: 0, delta: { content: 'second notes' }, finish_reason: 'stop' }] }]) });
  const { conversation: again } = await compactor.compact(conversation);
  assert.equal(again.messages.filter((m) => m.content === REQUEST).length, 1);
  assert.equal(again.messages.filter((m) => /^Notes from earlier/.test(m.content ?? '')).length, 1, 'notes do not pile up');
  assertSendable(again.messages);
});

test('a reply making more calls than keepRecent is kept whole', () => {
  const { recent } = ContextBudget.split(longTask(3, { calls: 9 }).messages);
  assert.equal(recent.length, 10, 'the call and its nine answers');
});

test('what was kept is shortened when it does not fit by itself', async (t) => {
  const { compactor } = await compactorWith(t, 'the notes');
  const targetFits = (messages) => new TokenEstimator().estimate({ messages }) <= 1500;
  const { conversation, compacted } = await compactor.compact(longTask(), { targetFits });
  assert.equal(compacted, true);
  assert.ok(targetFits(conversation.messages));
  assert.ok(conversation.messages.some((m) => /the notes/.test(m.content ?? '')), 'without losing the summary');
  assertSendable(conversation.messages);
});

test('the fallback shortens the files held inside write calls', async (t) => {
  const { compactor } = await compactorWith(t);
  const targetFits = (messages) => new TokenEstimator().estimate({ messages }) <= 4000;
  const result = await compactor.compact(longTask(14, { tool: 'write' }), { canAfford: () => false, targetFits });
  assert.equal(result.compacted, true);
  assert.ok(targetFits(result.conversation.messages));
  const call = result.conversation.messages.find((m) => m.tool_calls).tool_calls[0];
  const args = JSON.parse(call.function.arguments);
  assert.match(args.path, /^f\d+\.js$/, 'short values are untouched');
  assert.match(args.content, /elided by compaction/);
  assertSendable(result.conversation.messages);
});

test('the fallback can drop the oldest steps of a single task', async (t) => {
  const { compactor } = await compactorWith(t);
  const targetFits = (messages) => new TokenEstimator().estimate({ messages }) <= 400;
  const c = longTask(30);
  const { conversation } = await compactor.compact(c, { canAfford: () => false, targetFits });
  assert.ok(targetFits(conversation.messages));
  assert.ok(conversation.messages.some((m) => m.content === REQUEST), 'but never the request');
  assert.equal(conversation.messages.at(-1).tool_call_id, c.messages.at(-1).tool_call_id, 'and it keeps the latest');
  assertSendable(conversation.messages);
});

test('shortening twice does not lose the true size', () => {
  const once = elide({ role: 'tool', tool_call_id: 'x', content: `head\n${'y'.repeat(5000)}` });
  assert.deepEqual(elide(once), once);
});

test('a call carrying a provider field is not altered', () => {
  // Gemini signs its calls and rejects one it does not recognise.
  const message = { role: 'assistant', content: null, tool_calls: [{
    id: 'c', type: 'function', extra_content: { google: { thought_signature: 'sig' } },
    function: { name: 'write', arguments: JSON.stringify({ content: 'z'.repeat(900) }) },
  }] };
  assert.deepEqual(elide(message), message);
});

test('arguments that were cut off partway become valid JSON', () => {
  assert.doesNotThrow(() => JSON.parse(shortenArguments(`{"content":"${'z'.repeat(900)}`)));
});

test('a summary that was cut off loses its broken last line and says so', async (t) => {
  const { fake, compactor } = await compactorWith(t);
  fake.respond({ sse: frameChunks([{ choices: [{
    index: 0, delta: { content: '- changed src/a.js\n- next is src/agent/Tok' }, finish_reason: 'length',
  }] }]) });
  const { conversation } = await compactor.compact(longConversation());
  const notes = conversation.messages[1].content;
  assert.match(notes, /changed src\/a\.js/);
  assert.doesNotMatch(notes, /src\/agent\/Tok/);
  assert.match(notes, /cut short/);
});

// --- room for the reply -----------------------------------------------------

test('part of the window is kept for the reply, and none of a rate limit', () => {
  const b = new ContextBudget({ estimator: new TokenEstimator(), replyReserve: 0.25 });
  assert.equal(b.roomFor(clientWith({ contextWindow: 65536 })), 49152);
  assert.equal(b.roomFor(clientWith({ limitTokens: 8000, contextWindow: 131072 })), 8000);
  assert.equal(b.roomFor(clientWith({ limitTokens: 8000 })), 8000);
  assert.equal(b.roomFor(clientWith()), null);
});

test('a high compactAt still compacts before the reserve is eaten', () => {
  const b = new ContextBudget({ estimator: new TokenEstimator(), compactAt: 0.95, replyReserve: 0.5 });
  const c = clientWith({ contextWindow: 1000 });
  const conversation = new Conversation().user('word '.repeat(450));
  const size = b.estimate(conversation);
  assert.ok(size > 500 && size < 950, `the premise: ${size}`);
  assert.equal(b.shouldCompact(conversation, [], c), true);
});

test('a refusal teaches the limit of a provider that publishes none', () => {
  const b = budget();
  const c = clientWith();
  b.noteRefusal('fake', 5000);
  b.noteRefusal('fake', 9000);
  assert.equal(b.limitFor(c), 5000, 'the smallest refusal is the one that binds');
  assert.ok(b.roomFor(c) < 5000);
});

// --- by size, and deeply ----------------------------------------------------

const sizeOf = (messages) => new TokenEstimator().estimate({ messages });

test('old tool results are shortened first, without asking for a summary', async (t) => {
  const { fake, compactor } = await compactorWith(t);
  const c = longTask();
  const goal = sizeOf(c.messages) / 2;
  const { conversation, compacted } = await compactor.compact(c, { reached: (m) => sizeOf(m) <= goal });
  assert.equal(compacted, true);
  assert.equal(fake.requests.length, 0);
  assert.ok(sizeOf(conversation.messages) <= goal);
  const elided = conversation.messages.filter((m) => m.role === 'tool').map((m) => /elided/.test(m.content));
  assert.ok(elided[0] && !elided.at(-1));
  assert.deepEqual(elided, [...elided].sort((a, b) => b - a), 'the oldest go first and the rest are whole');
  assert.equal(conversation.length, c.length, 'no message was lost');
});

test('when shortening is not enough, a summary keeps what fits by size', async (t) => {
  const { compactor } = await compactorWith(t, 'notes');
  const c = new Conversation({ system: 's' });
  for (let i = 0; i < 30; i++) { c.user(`question ${i} `.repeat(30)); c.assistant({ content: `answer ${i} `.repeat(30) }); }
  const goal = sizeOf(c.messages) / 2;
  const { conversation } = await compactor.compact(c, { reached: (m) => sizeOf(m) <= goal });
  assert.match(conversation.messages[1].content, /notes/);
  assert.ok(conversation.length > KEEP_RECENT + 10, `${conversation.length}: small messages are not cut at six`);
  assert.ok(sizeOf(conversation.messages) < goal * 1.1);
});

test('the latest results survive when the last reply asked for too much', async (t) => {
  // Twelve files asked for at once, in a window that holds a few. Shortening all
  // of them meant the model had seen none, and could only ask again.
  const { compactor } = await compactorWith(t);
  const c = longTask(1, { calls: 12 });
  const room = sizeOf(c.messages) / 2;
  const { conversation } = await compactor.compact(c, { targetFits: (m) => sizeOf(m) <= room, reached: (m) => sizeOf(m) <= room / 2 });
  const whole = conversation.messages.filter((m) => m.role === 'tool' && !/elided/.test(m.content));
  assert.ok(whole.length >= 4, `${whole.length} kept whole`);
  assert.ok(sizeOf(conversation.messages) <= room);
});

test('a read is stale once its file changed or was read again', () => {
  const step = (id, name, args) => [
    { role: 'assistant', tool_calls: [{ id, function: { name, arguments: JSON.stringify(args) } }] },
    { role: 'tool', tool_call_id: id, content: 'x' },
  ];
  const messages = [
    ...step('a', 'read', { path: 'kept.js' }),
    ...step('b', 'read', { path: 'edited.js' }),
    ...step('c', 'read', { path: 'again.js' }),
    ...step('d', 'read', { path: 'paged.js', offset: 1 }),
    ...step('e', 'edit', { path: 'edited.js' }),
    ...step('f', 'read', { path: 'again.js' }),
    ...step('g', 'read', { path: 'paged.js', offset: 401 }),
  ];
  const order = elisionOrder(messages, messages.length);
  assert.deepEqual(order.slice(0, 2), [3, 5], 'the edited file and the one reread; another page is not a reread');
  assert.deepEqual([...order].sort((x, y) => x - y), [...messages.keys()], 'everything once');
});

test('the goal is well below the trigger, wherever the trigger is', () => {
  const b = new ContextBudget({ estimator: new TokenEstimator(), compactAt: 0.7, compactTo: 0.5 });
  const c = clientWith({ contextWindow: 10000 });
  assert.equal(b.triggerFor(c), 7000);
  assert.equal(b.goalFor(c), 3500);
  assert.equal(b.goalFor(clientWith()), null);
});

// --- notes from the whole conversation --------------------------------------

// What Loop passes for a client whose window is the limit.
function windowed(c, contextWindow, tools = [{ type: 'function', function: { name: 'read', parameters: {} } }]) {
  const b = budget();
  const client = clientWith({ contextWindow });
  const size = b.sizer(c, tools);
  return {
    targetFits: (m) => size(m) <= b.roomFor(client),
    reached: (m) => size(m) <= b.goalFor(client),
    notes: b.notesFor(c, tools, client),
  };
}

test('notes are asked for with everything read still in view', async (t) => {
  // The transcript a summary works from holds only the first lines of a result,
  // so whatever was learned further down was lost and had to be read again.
  const { fake, compactor } = await compactorWith(t, 'line is 3 in f3.js');
  const c = longTask(8);
  const options = windowed(c, 30000);
  const { conversation, compacted, mechanical } = await compactor.compact(c, options);
  assert.equal(compacted, true);
  assert.equal(mechanical, undefined);
  assert.equal(fake.requests.length, 1);

  const sent = fake.lastRequest.body;
  assert.deepEqual(sent.messages.slice(0, -1), JSON.parse(JSON.stringify(c.messages)), 'the conversation as it stood, so a server can reuse it');
  assert.equal(sent.messages.at(-1).role, 'user');
  assert.deepEqual(sent.tools, options.notes.tools, 'and the same tools, for the same reason');

  assert.equal(conversation.messages[1].content, REQUEST, 'the request first');
  assert.match(conversation.messages[2].content, /under way.*line is 3 in f3\.js/s, 'then how far it has got');
  assert.ok(options.reached(conversation.messages));
  assertSendable(conversation.messages);
});

test('when the last result makes it too big, notes are taken from what came before', async (t) => {
  const { fake, compactor } = await compactorWith(t, 'the notes');
  const c = longTask(6);
  c.assistant({ toolCalls: [{ id: 'big', name: 'read', arguments: '{}' }] });
  c.toolResult('big', `big.js\n${'const big = 1;\n'.repeat(900)}`);
  const { conversation } = await compactor.compact(c, windowed(c, 24000));
  assert.equal(fake.requests.length, 1);
  assert.equal(fake.lastRequest.body.messages.length, c.length - 2 + 1);
  assert.equal(conversation.messages.at(-1).content, c.messages.at(-1).content, 'and the new result is kept whole');
});

test('no notes are asked for where tokens a minute are what bind', () => {
  const b = budget();
  const c = longTask(3);
  assert.equal(b.notesFor(c, [], clientWith({ limitTokens: 8000, contextWindow: 131072 })), null);
  assert.equal(b.notesFor(c, [], clientWith({ limitTokens: 8000 })), null);
  assert.equal(b.notesFor(c, [], clientWith()), null);
  assert.ok(b.notesFor(c, [], clientWith({ limitTokens: 625000, contextWindow: 131072 })));
});

test('a model that calls a tool instead of writing notes costs nothing but the try', async (t) => {
  const { fake, compactor } = await compactorWith(t);
  fake.respond({ sse: frameChunks([{ choices: [{ index: 0, delta: { tool_calls: [
    { index: 0, id: 'x', function: { name: 'read', arguments: '{}' } },
  ] }, finish_reason: 'tool_calls' }] }]) });
  const c = longTask(8);
  const { conversation, compacted } = await compactor.compact(c, windowed(c, 24000));
  assert.equal(compacted, true);
  assert.equal(conversation.length, c.length, 'old results are shortened, as before');
  assertSendable(conversation.messages);
});

// --- the provider's own count -----------------------------------------------

test('a counted request is known exactly, and only what follows is estimated', () => {
  const b = budget();
  const c = new Conversation().user('word '.repeat(2000));
  const guess = b.estimate(c, []);
  const actual = Math.round(guess * 0.6);
  b.measured(c, [], actual);
  assert.equal(b.estimate(c, []), actual);
  c.assistant({ content: 'word '.repeat(2000) });
  assert.ok(Math.abs(b.estimate(c, []) - 2 * actual) < 0.05 * actual, 'what was added is costed at the same rate');
});

test('a count says nothing about another conversation or other tools', () => {
  const b = budget();
  const c = new Conversation().user('word '.repeat(2000));
  const guess = b.estimate(c, []);
  b.measured(c, [], Math.round(guess * 0.6));
  assert.equal(b.estimate(Conversation.fromJSON(c.messages), []), guess);
  assert.notEqual(b.estimate(c, [{ type: 'function' }]), Math.round(guess * 0.6));
});

test('an absurd count is ignored', () => {
  const b = budget();
  const c = new Conversation().user('word '.repeat(2000));
  const guess = b.estimate(c, []);
  for (const odd of [1, guess * 50, NaN, undefined, 0]) b.measured(c, [], odd);
  assert.equal(b.estimate(c, []), guess);
});

test('KEEP_RECENT is a stated number, not a magic one', () => {
  assert.ok(Number.isInteger(KEEP_RECENT) && KEEP_RECENT >= 2);
});
