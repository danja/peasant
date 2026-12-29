import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { FakeProvider, frameChunks, textChunks } from './lib/FakeProvider.js';

const bin = fileURLToPath(new URL('../../bin/peasant.js', import.meta.url));

async function setup(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'peasant-run-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const provider = await new FakeProvider().start();
  t.after(() => provider.stop());
  const home = path.join(root, 'home');
  const start = (args, env = {}) => spawn(process.execPath, [bin, ...args], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      HOME: root,
      PEASANT_HOME: home,
      PEASANT_PROVIDERS: 'ollama',
      OLLAMA_BASE_URL: provider.baseUrl,
      ...env,
    },
    timeout: 5000,
  });
  const invoke = (args, { input = '', env = {} } = {}) => new Promise((resolve, reject) => {
    const child = start(args, env);
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (text) => { stdout += text; });
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
  return { provider, invoke, start, home };
}

test('run reads piped tasks, offers read-only tools, and saves the answer', async (t) => {
  const { provider, invoke, home } = await setup(t);
  provider.respond({ chunks: textChunks('**answer**') });
  const task = 'Review the code.\nFocus on tests.\n';
  const result = await invoke(['run', '--read-only', '--answer-only', '-'], { input: task });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, '**answer**\n');
  assert.match(result.stderr, /session/);
  assert.equal(provider.lastRequest.body.messages.at(-1).content, task);
  assert.deepEqual(provider.lastRequest.body.tools.map((tool) => tool.function.name), ['read', 'ls', 'glob', 'grep']);
  const dir = path.join(home, 'sessions');
  const [file] = await readdir(dir);
  assert.match(await readFile(path.join(dir, file), 'utf8'), /"content":"\*\*answer\*\*"/);
});

test('run --json reports a completed turn limit with exit 2', async (t) => {
  const { provider, invoke } = await setup(t);
  provider.respond({ chunks: [{
    choices: [{
      index: 0,
      delta: { tool_calls: [{ index: 0, id: 'list', function: { name: 'ls', arguments: '{}' } }] },
      finish_reason: 'tool_calls',
    }],
  }] });
  const result = await invoke(['run', '--read-only', '--json', 'list'], { env: { PEASANT_MAX_TURNS: '1' } });
  assert.equal(result.code, 2, result.stderr);
  const events = result.stdout.trim().split('\n').map(JSON.parse);
  assert.deepEqual(events[0], { type: 'run.started', schema: 1 });
  assert.ok(events.some((event) => event.type === 'tool.completed' && event.name === 'ls'));
  assert.deepEqual(events.at(-1), { type: 'run.completed', status: 'turn_limit', exit_code: 2 });
});

test('run reports a reply that ran out of room with exit 2', async (t) => {
  const { provider, invoke } = await setup(t);
  provider.respond({ chunks: [{ choices: [{ index: 0, delta: { content: 'half an' }, finish_reason: 'length' }] }] });
  const result = await invoke(['run', '--read-only', '--json', 'explain']);
  assert.equal(result.code, 2, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim().split('\n').at(-1)),
    { type: 'run.completed', status: 'cut_off', exit_code: 2 });
});

test('a run that fails after compacting saves the steps taken since', async (t) => {
  const { provider, invoke, home } = await setup(t);
  await writeFile(path.join(home, '..', 'a.txt'), 'some words on a line\n'.repeat(300));
  const call = (id) => ({ chunks: [{ choices: [{
    index: 0,
    delta: { tool_calls: [{ index: 0, id, function: { name: 'read', arguments: '{"path":"a.txt"}' } }] },
    finish_reason: 'tool_calls',
  }] }] });
  for (const id of ['one', 'two']) provider.respond(call(id));
  provider.respond({ chunks: textChunks('the notes') });
  provider.respond(call('later'));
  provider.respond({ status: 400, json: { error: { message: 'boom' } } });

  const result = await invoke(['run', '--read-only', 'look'], { env: { OLLAMA_CONTEXT_LENGTH: '6000' } });
  assert.notEqual(result.code, 0);
  assert.match(result.stdout + result.stderr, /compacted/, 'the premise');
  const dir = path.join(home, 'sessions');
  const [file] = await readdir(dir);
  const last = (await readFile(path.join(dir, file), 'utf8')).trim().split('\n').at(-1);
  assert.ok(last.includes('"tool_call_id":"later"'), last.slice(0, 200));
});

test('run returns exit 1 after two empty replies', async (t) => {
  const { provider, invoke } = await setup(t);
  provider.respond({ chunks: textChunks('') }).respond({ chunks: textChunks('') });
  const result = await invoke(['run', '--read-only', '--answer-only', 'review']);
  assert.equal(result.code, 1, result.stderr);
  assert.equal(result.stdout, '');
});

test('run deadline ends a silent request and reports timeout separately', async (t) => {
  const { provider, invoke } = await setup(t);
  provider.respond({ hang: true });
  const result = await invoke(['run', '--read-only', '--json', '--timeout=1', 'review']);
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /deadline exceeded/);
  assert.deepEqual(JSON.parse(result.stdout.trim().split('\n').at(-1)),
    { type: 'run.completed', status: 'timeout', exit_code: 2 });
});

test('provider idle limit covers silence before and after the first token', async (t) => {
  const { provider, invoke } = await setup(t);
  provider.respond({ hang: true }).respond({ hang: true, partial: frameChunks(textChunks('partial')) });
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await invoke(['run', '--read-only', '--answer-only', 'review'],
      { env: { PEASANT_STREAM_IDLE_MS: '100' } });
    assert.equal(result.code, 70, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /stream idle for 100 ms/);
  }
});

test('a resumed interactive session can rewind before sending the next task', async (t) => {
  const { provider, invoke } = await setup(t);
  provider.respond({ chunks: textChunks('first answer') }).respond({ chunks: textChunks('second answer') });
  const first = await invoke(['--allow-all'], { input: 'first task\n/exit\n' });
  assert.equal(first.code, 0, first.stderr);
  const second = await invoke(['--allow-all', '--resume'], { input: '/rewind\nsecond task\n/exit\n' });
  assert.equal(second.code, 0, second.stderr);
  assert.match(second.stdout, /Conversation rewound/);
  const messages = provider.lastRequest.body.messages;
  assert.deepEqual(messages.filter((message) => message.role !== 'system'),
    [{ role: 'user', content: 'second task' }]);
});

test('/turns raises the limit for the session, and refuses what the setting would', async (t) => {
  const { provider, invoke } = await setup(t);
  const list = { chunks: [{
    choices: [{
      index: 0,
      delta: { tool_calls: [{ index: 0, id: 'list', function: { name: 'ls', arguments: '{}' } }] },
      finish_reason: 'tool_calls',
    }],
  }] };
  provider.respond(list).respond(list).respond({ chunks: textChunks('finished') });
  const result = await invoke(['--allow-all'], {
    input: '/turns\nlook\n/turns many\n/turns 201\n/turns 2\ncontinue\n/exit\n',
    env: { PEASANT_MAX_TURNS: '1' },
  });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /a task may take 1 turn\b/);
  assert.match(result.stdout, /turn limit in 1 turn\b[^]*\/turns <n> raises it/);
  assert.match(result.stdout, /\/turns must be a number/);
  assert.match(result.stdout, /\/turns must be between 1 and 200/);
  assert.match(result.stdout, /a task may take 2 turns/);
  // One look before the raise; the second look and the answer after it.
  assert.equal(provider.requests.filter((r) => r.body?.messages).length, 3);
  assert.match(result.stdout, /finished/);
  assert.equal(result.stdout.match(/stopped at the turn limit/g).length, 1);
});

const lsCall = (id) => ({ chunks: [{ choices: [{
  index: 0,
  delta: { tool_calls: [{ index: 0, id, function: { name: 'ls', arguments: '{}' } }] },
  finish_reason: 'tool_calls',
}] }] });

// Waits for the provider to be asked for the nth time, which is the only moment
// at which it is known what the process has already done.
async function asked(provider, n) {
  const deadline = Date.now() + 5000;
  while (provider.requests.filter((r) => r.body?.messages).length < n) {
    assert.ok(Date.now() < deadline, `request ${n} never came`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

for (const [how, args, input] of [
  ['an interactive session', ['--allow-all'], 'look around\n'],
  ['a run', ['run', '--read-only', 'look around'], ''],
]) {
  test(`${how} killed in the middle of a task can be resumed from where it was`, async (t) => {
    const { provider, invoke, start } = await setup(t);
    provider.respond(lsCall('one')).respond(lsCall('two')).respond({ hang: true });
    const child = start(args);
    child.stdin.write(input);
    const closed = new Promise((resolve) => child.on('close', resolve));
    await asked(provider, 3);
    child.kill('SIGKILL');
    await closed;

    provider.respond({ chunks: textChunks('done') });
    const resumed = await invoke(['--allow-all', '--resume'], { input: 'go on\n/exit\n' });
    assert.equal(resumed.code, 0, resumed.stderr);
    const messages = provider.lastRequest.body.messages;
    assert.deepEqual(messages.map((m) => m.tool_call_id ?? m.role),
      ['system', 'user', 'assistant', 'one', 'assistant', 'two', 'user'], 'each step once, in order');
    assert.equal(messages[1].content, 'look around');
  });
}

test('a listing whose reader has gone ends quietly', async (t) => {
  const { start, home } = await setup(t);
  const dir = path.join(home, 'sessions');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, '20260101T000000-aaaaaa.jsonl'), '{"type":"session","root":"/work"}\n');
  const child = start(['sessions']);
  child.stdout.destroy();
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(stderr, '');
  assert.equal(code, 0);
});

for (const [how, args, input] of [
  ['a run', ['run', '--read-only', 'look around'], ''],
  ['an interactive session', ['--allow-all'], 'look around\n'],
]) {
  test(`${how} whose reader has gone stops, and keeps what it did`, async (t) => {
    const { provider, start, home } = await setup(t);
    provider.respond(lsCall('one')).respond({ hang: true });
    const child = start(args);
    child.stdout.destroy();
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
    child.stdin.write(input);
    const code = await new Promise((resolve) => child.on('close', resolve));
    assert.equal(code, 141, stderr);
    assert.doesNotMatch(stderr, /EPIPE/);
    const [file] = await readdir(path.join(home, 'sessions'));
    assert.match(await readFile(path.join(home, 'sessions', file), 'utf8'), /"type":"session"/);
  });
}
