// Settings that were parsed, validated and then ignored. Each of these sets one
// to something other than its default and looks at what peasant does, because a
// changed preferences object is what we had while nothing worked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from '../../src/cli/context.js';
import { makeLoop } from '../../src/cli/agent.js';
import { run } from '../../src/cli/run.js';
import { Conversation } from '../../src/agent/Conversation.js';
import { Terminal } from '../../src/ui/Terminal.js';
import { FakeProvider, frameChunks, textChunks } from './lib/FakeProvider.js';

const quiet = () => new Terminal({ out: { write() {} }, err: { write() {} }, colour: false, env: {} });

async function setup(t, settings) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peasant-settings-'));
  const fake = await new FakeProvider().start();
  t.after(async () => { await fake.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const env = {
    PEASANT_HOME: dir, PEASANT_PROVIDERS: 'ollama', OLLAMA_BASE_URL: fake.baseUrl, OLLAMA_MODEL: 'm', ...settings,
  };
  const ctx = await build(quiet(), env, { allowAll: true, mcp: false });
  return { fake, ctx, env, dir };
}

test('PEASANT_MAX_TOOL_RESULT caps what goes back to the model', async (t) => {
  const { fake, ctx } = await setup(t, { PEASANT_MAX_TOOL_RESULT: '300' });
  fake.respond({ sse: frameChunks([{
    choices: [{
      index: 0,
      delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'bash', arguments: '{"command":"seq 1 2000"}' } }] },
      finish_reason: 'tool_calls',
    }],
  }]) }).respond({ chunks: textChunks('done') });

  for await (const _ of makeLoop(ctx).run(new Conversation().user('count'))) { /* drain */ }
  const sent = fake.lastRequest.body.messages.find((m) => m.role === 'tool').content;
  assert.match(sent, /characters omitted/);
  assert.ok(sent.length <= 300, `${sent.length} characters were sent`);
});

test('PEASANT_KEEP_RECENT decides how much compaction leaves alone', async (t) => {
  const { fake, ctx } = await setup(t, { PEASANT_KEEP_RECENT: '2' });
  fake.respond({ chunks: textChunks('short notes') });
  const conversation = Conversation.fromJSON(['a', 'b', 'c', 'd'].map((c, i) => ({
    role: i % 2 ? 'assistant' : 'user', content: `${c} `.repeat(400),
  })));
  const outcome = await ctx.compactor.compact(conversation);
  assert.equal(outcome.compacted, true, 'four messages is under the default of six, so nothing would be old');
  assert.equal(outcome.summarised, 2);
});

test('PEASANT_REPLY_RESERVE decides how much of the window a request may use', async (t) => {
  const { ctx } = await setup(t, { PEASANT_REPLY_RESERVE: '0.5', OLLAMA_CONTEXT_LENGTH: '8000' });
  assert.equal(ctx.budget.roomFor(ctx.clients[0]), 4000);
});

test('PEASANT_COMPACT_TO decides how far compaction cuts', async (t) => {
  const { ctx } = await setup(t, { PEASANT_COMPACT_TO: '0.25', PEASANT_COMPACT_AT: '0.5', OLLAMA_CONTEXT_LENGTH: '8000' });
  assert.equal(ctx.budget.goalFor(ctx.clients[0]), 1000);
});

test('PEASANT_BACKOFF_MS is the wait after a 429 that names none', async (t) => {
  const { fake, ctx } = await setup(t, { PEASANT_BACKOFF_MS: '90000' });
  fake.respond({ status: 429, json: {} });
  await assert.rejects(ctx.clients[0].complete({ messages: [{ role: 'user', content: 'x' }] }), /retry in 90s/);
});

test('PEASANT_KEEP_SESSIONS decides how many sessions survive', async (t) => {
  const { fake, env, dir } = await setup(t, { PEASANT_KEEP_SESSIONS: '2' });
  // Written rather than run: ids made within one second sort by their random part.
  const sessions = path.join(dir, 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  for (let i = 1; i <= 4; i++) fs.writeFileSync(path.join(sessions, `2020010${i}T000000-old.jsonl`), '');
  fake.respond({ chunks: textChunks('ok') });
  await run(quiet(), env, 'hello', { readOnly: true });
  assert.equal(fs.readdirSync(path.join(dir, 'sessions')).length, 2);
});
