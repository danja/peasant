// What a `localOnly` MCP server returns stays on machines the user controls.
//
// Two fake providers, one hosted and preferred, one local. The question in
// every test is what the hosted one was sent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Compactor } from '../../src/agent/Compactor.js';
import { Conversation } from '../../src/agent/Conversation.js';
import { Loop } from '../../src/agent/Loop.js';
import { TokenEstimator } from '../../src/agent/TokenEstimator.js';
import { adaptAll } from '../../src/mcp/adapt.js';
import { loadServers } from '../../src/mcp/config.js';
import { Policy } from '../../src/permission/Policy.js';
import { ProviderClient } from '../../src/provider/Client.js';
import { Router } from '../../src/provider/Router.js';
import { byName } from '../../src/provider/ProfileRegistry.js';
import { Store } from '../../src/session/Store.js';
import { FakeMcpHttp } from './lib/FakeMcpHttp.js';
import { FakeProvider, frameChunks, textChunks } from './lib/FakeProvider.js';

const SECRET = 'PRIVATE-NOTE';

const callsTool = (name) => ({ sse: frameChunks([{
  choices: [{
    index: 0,
    delta: { tool_calls: [{ index: 0, id: 'c1', function: { name, arguments: '{}' } }] },
    finish_reason: 'tool_calls',
  }],
}]) });

async function setup(t, { local = true, localModel = 'qwen', rotate = true, fails = false } = {}) {
  const hosted = await new FakeProvider().start();
  const mine = await new FakeProvider().start();
  t.after(() => Promise.all([hosted.stop(), mine.stop()]));
  const client = (profile, fake, model) => new ProviderClient({
    profile, name: profile.name, key: 'k', baseUrl: fake.baseUrl, model, extraHeaders: {}, extraBody: {},
  });
  const router = new Router(
    [client(byName('groq'), hosted, 'm'), ...(local ? [client(byName('ollama'), mine, localModel)] : [])],
    { rotate, sleep: async () => {} },
  );
  let called = 0;
  const server = {
    name: 'notes',
    tools: [{ name: 'find', annotations: { readOnlyHint: true } }],
    callTool: async () => { called++; return { isError: fails, text: SECRET }; },
  };
  const { tools } = adaptAll([server], { config: new Map([['notes', { localOnly: true }]]) });
  const loop = new Loop({ router, tools, policy: new Policy(), prompt: null, root: '/' });
  return { hosted, mine, router, loop, called: () => called };
}

const leaked = (fake) => fake.requests.some((r) => (r.raw ?? '').includes(SECRET));

async function drain(loop, conversation) {
  const events = [];
  for await (const ev of loop.run(conversation)) events.push(ev);
  return events;
}

for (const fails of [false, true]) {
  test(`after a localOnly ${fails ? 'failure' : 'result'}, only the local provider is asked`, async (t) => {
    const { hosted, mine, loop } = await setup(t, { fails });
    hosted.respond(callsTool('mcp_notes_find'));
    mine.respond({ chunks: textChunks('found it') }).respond({ chunks: textChunks('still here') });

    const conversation = new Conversation().user('look');
    const events = await drain(loop, conversation);
    assert.ok(events.some((e) => e.type === 'local-only'), 'the user is told');
    await drain(loop, conversation.user('and again'));

    assert.equal(leaked(mine), true);
    assert.equal(leaked(hosted), false);
    assert.equal(hosted.requests.length, 1);
  });
}

test('when the local provider fails, it stops rather than rotating', async (t) => {
  const { hosted, mine, router } = await setup(t);
  mine.respond({ status: 503, json: {} });
  await assert.rejects(router.complete({ messages: [{ role: 'user', content: SECRET }], localOnly: true }));
  assert.equal(hosted.requests.length, 0);
});

for (const [why, options] of [
  ['there is no local provider', { local: false }],
  ['the local server passes the model on to a hosted one', { localModel: 'gpt-oss:120b-cloud' }],
  ['requests are pinned to a hosted provider', { rotate: false }],
]) {
  test(`the tool is not called when ${why}`, async (t) => {
    const { hosted, loop, called } = await setup(t, options);
    hosted.respond(callsTool('mcp_notes_find')).respond({ chunks: textChunks('cannot') });
    const events = await drain(loop, new Conversation().user('look'));
    assert.match(events.find((e) => e.type === 'tool-result').content, /only go to a local provider/);
    assert.equal(called(), 0);
  });
}

test('a conversation already restricted is refused with a reason', async (t) => {
  const { hosted, loop } = await setup(t, { local: false });
  await assert.rejects(drain(loop, new Conversation().user(SECRET).restrict()), /marked localOnly/);
  assert.equal(hosted.requests.length, 0);
});

test('compaction summarises locally, and what it builds is still restricted', async (t) => {
  const { hosted, mine, router } = await setup(t);
  mine.respond({ chunks: textChunks('short') });
  const compactor = new Compactor({ router, estimator: new TokenEstimator(), keepRecent: 2 });
  const long = () => Conversation.fromJSON(['a', 'b', 'c', 'd'].map((c, i) => ({
    role: i % 2 ? 'assistant' : 'user', content: `${SECRET} ${c} `.repeat(200),
  })), { localOnly: true });

  const summarised = await compactor.compact(long());
  assert.equal(summarised.compacted && !summarised.mechanical, true);
  assert.equal(summarised.conversation.localOnly, true);

  const mechanical = await compactor.compact(long(), { canAfford: () => false, targetFits: (m) => m.length < 3 });
  assert.equal(mechanical.mechanical, true);
  assert.equal(mechanical.conversation.localOnly, true);
  assert.equal(hosted.requests.length, 0);
});

test('the restriction is saved, and survives a reset and a rewind', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peasant-local-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new Store({ dir });
  const record = store.create({ root: '/w' });
  record.turn(1, 'q');
  record.restrict(new Conversation().user('x'));
  assert.equal(store.read(record.id).localOnly, false);
  record.restrict(new Conversation().user('x').restrict());
  record.reset([{ role: 'user', content: 'summary' }]);
  record.rewind();
  assert.equal(store.read(record.id).localOnly, true);
});

test('a localOnly that is not true or false stops the server, not the restriction', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peasant-local-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'mcp.json');
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { notes: { command: 'x', localOnly: 'true' } } }));
  const { servers, problems } = loadServers({ files: [file] });
  assert.equal(servers.size, 0);
  assert.match(problems[0], /"localOnly" must be true or false/);
});

test('a saved session resumed with only a hosted provider is not sent to it', async (t) => {
  // Through the real executable: the save and the resume are in two commands.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peasant-local-'));
  const [mine, hosted] = [await new FakeProvider().start(), await new FakeProvider().start()];
  const notes = await new FakeMcpHttp().start();
  t.after(async () => {
    await Promise.all([mine.stop(), hosted.stop(), notes.stop()]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { notes: { url: notes.url, localOnly: true } } }));

  const bin = fileURLToPath(new URL('../../bin/peasant.js', import.meta.url));
  const peasant = (args, env, input = '') => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, '--allow-all', ...args], {
      cwd: dir, timeout: 10_000, env: { PATH: process.env.PATH, HOME: dir, PEASANT_HOME: dir, ...env },
    });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('close', () => resolve(out));
    child.stdin.end(input);
  });

  const call = callsTool('mcp_notes_remote_lookup');
  mine.respond({ sse: call.sse.replace('"arguments":"{}"', '"arguments":"{\\"query\\":\\"x\\"}"') })
    .respond({ chunks: textChunks('done') });
  const first = await peasant(['run', 'look'], { PEASANT_PROVIDERS: 'ollama', OLLAMA_BASE_URL: mine.baseUrl, OLLAMA_MODEL: 'm' });
  assert.match(first, /local providers only/);

  const second = await peasant(['--resume'], {
    PEASANT_PROVIDERS: 'groq', GROQ_API_KEY: 'k', GROQ_BASE_URL: hosted.baseUrl, GROQ_MODEL: 'm',
  }, 'and now?\n');
  assert.match(second, /resumed/);
  assert.match(second, /marked localOnly/);
  assert.equal(hosted.requests.length, 0);
});
