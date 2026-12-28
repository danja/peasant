// A run that only reads and searches is reminded, then has to act or ask. The
// case that mattered was searching done through the shell, so most of these use it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Progress, onlyLooks, questionFor, readReply } from '../../src/agent/progress.js';
import { Loop } from '../../src/agent/Loop.js';
import { Conversation } from '../../src/agent/Conversation.js';
import { Policy } from '../../src/permission/Policy.js';
import { TOOLS } from '../../src/tools/registry.js';
import { build } from '../../src/cli/context.js';
import { makeLoop } from '../../src/cli/agent.js';
import { Terminal } from '../../src/ui/Terminal.js';
import { FakeProvider, frameChunks, textChunks } from './lib/FakeProvider.js';

test('knows a shell command that only looks', () => {
  for (const c of [
    'grep -rn "barsPerChord" ~/x/src --include=*.h | head; ls ~/x/src/',
    "find . -name '*.hpp' | xargs grep -ln \"ScorePattern\" 2>/dev/null | head -3",
    "sed -n '15,45p' Score.h", 'cat a.txt 2>&1 | wc -l', 'cd sub && git log --oneline',
    `awk '$1 > 3 { print }' a.txt`, 'LC_ALL=C sort a.txt',
    'for f in *.md; do echo "-- $f"; if grep -q x "$f"; then head "$f"; fi; done',
  ]) assert.equal(onlyLooks(c), true, c);
});

test('knows a shell command that does something', () => {
  for (const c of [
    'npm test', 'python3 make.py', 'sed -i s/a/b/ x', 'cat a > b', 'cat <<EOF', 'rm x', 'find . -delete', 'find . -exec rm {} +',
    'grep x a && make', 'git commit -m x', 'echo $(make)', 'echo "`make`"', 'ls | xargs rm', 'for f in *; do rm $f; done', 'mkdir a',
  ]) assert.equal(onlyLooks(c), false, c);
});

const tool = (name) => TOOLS.find((x) => x.name === name);
const did = (name, args, content, ok = true) => [{ tool: tool(name), args, ok, content }];

test('counts turns that only looked, and starts again when something is done', () => {
  const p = new Progress();
  assert.equal(p.turn(did('read', { path: 'a' }, 'x')), 1);
  assert.equal(p.turn(did('bash', { command: 'grep x a' }, '')), 2);
  assert.deepEqual(p.looked, ['a', 'grep x a']);
  assert.equal(p.turn(did('write', { path: 'b' }, 'wrote b')), 0);
  assert.deepEqual(p.looked, []);
});

test('a build that fails as it did before is not progress; a different edit is', () => {
  const p = new Progress();
  assert.equal(p.turn(did('bash', { command: 'make' }, 'error 1')), 0);
  assert.equal(p.turn(did('bash', { command: 'make' }, 'error 1')), 1);
  assert.equal(p.turn(did('bash', { command: 'make' }, 'error 2')), 0);
  assert.equal(p.turn(did('edit', { path: 'a', old: '1' }, 'edited a')), 0);
  assert.equal(p.turn(did('edit', { path: 'a', old: '2' }, 'edited a')), 0, 'same reply, another edit');
  assert.equal(p.turn(did('edit', { path: 'a', old: '3' }, 'no match', false)), 0);
  assert.equal(p.turn(did('edit', { path: 'a', old: '4' }, 'no match', false)), 1, 'same failure');
});

test('an unmarked reply is a question only when one was demanded', () => {
  assert.deepEqual(readReply('**QUESTION:** which?', { asking: false }), { question: true, text: 'which?' });
  assert.deepEqual(readReply('ANSWER: /etc/x', { asking: true }), { question: false, text: '/etc/x' });
  assert.equal(readReply('I am lost', { asking: true }).question, true);
  assert.equal(readReply('Done', { asking: false }).question, false);
  assert.match(questionFor(['a', 'grep b\nc']), /  a\n  grep b\n/);
});

// --- in the loop --------------------------------------------------------------

const call = (id, name, args) => ({ sse: frameChunks([{ choices: [{
  index: 0, finish_reason: 'tool_calls',
  delta: { tool_calls: [{ index: 0, id, function: { name, arguments: JSON.stringify(args) } }] },
}] }]) });
const say = (text) => ({ chunks: textChunks(text) });
const quiet = () => new Terminal({ out: { write() {} }, err: { write() {} }, colour: false, env: {} });

async function setup(t, settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peasant-progress-'));
  const fake = await new FakeProvider().start();
  t.after(async () => { await fake.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const env = {
    PEASANT_HOME: dir, PEASANT_PROVIDERS: 'ollama', OLLAMA_BASE_URL: fake.baseUrl, OLLAMA_MODEL: 'm',
    PEASANT_REMIND_AFTER: '2', PEASANT_ASK_AFTER: '3', ...settings,
  };
  const ctx = await build(quiet(), env, { allowAll: true, mcp: false });
  const go = async (loop = makeLoop(ctx)) => {
    const events = [];
    for await (const ev of loop.run(new Conversation().user('go'))) events.push(ev);
    return events;
  };
  const look = (n) => { for (let i = 0; i < n; i++) fake.respond(call(`l${i}`, 'bash', { command: `echo ${i}` })); };
  const lastResult = () => fake.lastRequest.body.messages.findLast((m) => m.role === 'tool').content;
  return { fake, go, look, lastResult, ctx };
}

test('a searching run is reminded, then told to ask, and its question ends it', async (t) => {
  const { fake, go, look, lastResult } = await setup(t);
  look(3);
  fake.respond(say('QUESTION: where is the format described?'));
  const events = await go();
  assert.deepEqual(events.filter((e) => e.type === 'searching').map((e) => [e.turns, e.asking]), [[2, false], [3, true]]);
  assert.match(lastResult(), /searching stops here/);
  const done = events.at(-1);
  assert.equal(done.reason, 'question');
  assert.equal(done.question, 'where is the format described?');
});

test('a run whose task was to find something out finishes with its answer', async (t) => {
  const { fake, go, look } = await setup(t);
  look(3);
  fake.respond(say('ANSWER: it is in docs/'));
  const done = (await go()).at(-1);
  assert.equal(done.reason, 'finished');
  assert.equal(done.result.content, 'it is in docs/');
});

test('acting after being told to ask is allowed, and clears it', async (t) => {
  const { fake, go, look, lastResult } = await setup(t);
  look(3);
  fake.respond(call('w', 'bash', { command: 'node -e 0' }));
  fake.respond(call('r', 'bash', { command: 'echo after' }));
  fake.respond(say('Done'));
  const events = await go();
  assert.equal(events.at(-1).reason, 'finished');
  assert.match(lastResult(), /after/, 'looking is allowed again');
});

test('a question asked after doing something is still a question', async (t) => {
  // As a real model did: told to ask, it ran one script, looked again, then asked.
  const { fake, go, look } = await setup(t);
  look(2);
  fake.respond(call('w', 'bash', { command: 'node -e 0' }));
  fake.respond(say('QUESTION: which file?'));
  const done = (await go()).at(-1);
  assert.equal(done.reason, 'question');
  assert.equal(done.question, 'which file?');
});

test('a model that searches on regardless has the question asked for it', async (t) => {
  const { go, look, lastResult, fake } = await setup(t);
  look(9);
  const events = await go();
  const done = events.at(-1);
  assert.equal(done.reason, 'question');
  assert.equal(done.turns, 5, 'three turns, then two refused');
  assert.match(done.question, /echo 2/);
  assert.match(lastResult(), /not run: searching has stopped/);
  assert.equal(fake.requests.filter((r) => r.path.endsWith('/completions')).length, 5);
});

test('0 turns both off, and so does having nothing but reading tools', async (t) => {
  const off = await setup(t, { PEASANT_REMIND_AFTER: '0', PEASANT_ASK_AFTER: '0' });
  off.look(6); off.fake.respond(say('Done'));
  assert.equal((await off.go()).at(-1).reason, 'finished');

  const reading = await setup(t);
  for (let i = 0; i < 6; i++) reading.fake.respond(call(`c${i}`, 'ls', {}));
  reading.fake.respond(say('Done'));
  const events = await reading.go(new Loop({
    router: reading.ctx.router, tools: TOOLS.filter((x) => !x.mutates), policy: new Policy({ mode: 'allow' }), root: reading.ctx.root,
    remindAfter: 2, askAfter: 3,
  }));
  assert.equal(events.at(-1).reason, 'finished');
  assert.equal(events.some((e) => e.type === 'searching'), false);
});

test('peasant run ends with exit 3, the question, and how to answer it', async (t) => {
  const { fake, look } = await setup(t);
  look(9);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peasant-progress-run-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = fileURLToPath(new URL('../../bin/peasant.js', import.meta.url));
  const { code, out, err } = await new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, 'run', '--allow-all', '--json', 'go'], { cwd: dir, timeout: 10_000, env: {
      PATH: process.env.PATH, HOME: dir, PEASANT_HOME: dir, PEASANT_PROVIDERS: 'ollama', OLLAMA_BASE_URL: fake.baseUrl,
      PEASANT_REMIND_AFTER: '2', PEASANT_ASK_AFTER: '3' } });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => resolve({ code, out, err }));
  });
  assert.equal(code, 3, err);
  const last = JSON.parse(out.trim().split('\n').at(-1));
  assert.equal(last.status, 'question');
  assert.match(last.question, /What should it use/);
  assert.match(err, /peasant --resume \d{8}T/);
});
