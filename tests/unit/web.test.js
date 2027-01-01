// `peasant serve`, driven over HTTP as a browser drives it: the real command, in
// its own process, against the fake provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Channel } from '../../src/web/Channel.js';
import { spanReader } from '../../src/ui/Ansi.js';
import { FakeProvider, textChunks } from './lib/FakeProvider.js';

const bin = fileURLToPath(new URL('../../bin/peasant.js', import.meta.url));

const toolCall = (name, args) => ({ chunks: [{ choices: [{
  index: 0,
  delta: { tool_calls: [{ index: 0, id: 'call', function: { name, arguments: JSON.stringify(args) } }] },
  finish_reason: 'tool_calls',
}] }] });

async function setup(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'peasant-web-')));
  const root = path.join(dir, 'work');
  const home = path.join(dir, 'home');
  fs.mkdirSync(root);
  const provider = await new FakeProvider().start();
  t.after(async () => { await provider.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

  const start = async (args = [], env = {}, { network = false } = {}) => {
    const child = spawn(process.execPath, [bin, 'serve', '--port=0', ...(network ? [] : ['--host=127.0.0.1']), ...args], {
      cwd: root,
      env: {
        PATH: process.env.PATH, HOME: dir, PEASANT_HOME: home,
        PEASANT_PROVIDERS: 'ollama', OLLAMA_BASE_URL: provider.baseUrl, ...env,
      },
      timeout: 20_000,
    });
    const ended = new Promise((resolve) => { child.on('close', resolve); });
    t.after(async () => { child.kill('SIGKILL'); await ended; });
    let printed = '';
    const [, base, token] = await new Promise((resolve, reject) => {
      const onData = (chunk) => {
        printed += chunk;
        const m = /(http:\S+)\/#token=(\S+)/.exec(printed);
        if (m) resolve(m);
      };
      child.stdout.setEncoding('utf8').on('data', onData);
      child.stderr.setEncoding('utf8').on('data', onData);
      ended.then((code) => reject(new Error(`ended with ${code}: ${printed}`)));
    });
    return { child, ended, base, token, ...client(t, base, token) };
  };
  return { provider, root, home, start };
}

function client(t, base, token) {
  const headers = { authorization: `Bearer ${token}` };
  const post = async (url, body = {}) => (await fetch(base + url, {
    method: 'POST', headers, body: JSON.stringify(body),
  })).status;

  // A browser: it keeps what it was sent, and can wait for something to be true.
  const browser = async () => {
    const stop = new AbortController();
    t.after(() => stop.abort());
    const res = await fetch(`${base}/events`, { headers, signal: stop.signal });
    const view = { text: '', state: null, prefill: null, resets: 0 };
    const waiting = new Set();
    const see = (e) => {
      if (e.type === 'reset') { view.text = ''; view.resets++; e.log.forEach(see); view.state = e.state; }
      if (e.type === 'output') view.text += e.spans.map((s) => s.text).join('');
      if (e.type === 'user') view.text += `[${e.text}]\n`;
      if (e.type === 'state') view.state = e.state;
      if (e.type === 'prefill') view.prefill = e.text;
    };
    (async () => {
      let rest = '';
      for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
        const lines = (rest + chunk).split('\n');
        rest = lines.pop();
        for (const line of lines) {
          see(JSON.parse(line));
          for (const check of waiting) check();
        }
      }
    })().catch(() => {});
    view.until = (what, met) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`never ${what}: ${JSON.stringify(view)}`)), 8000);
      const check = () => {
        if (!met(view)) return;
        clearTimeout(timer);
        waiting.delete(check);
        resolve(view);
      };
      waiting.add(check);
      check();
    });
    view.ready = () => view.until('ready', (v) => v.state?.phase === 'ready');
    view.asked = () => view.until('asked', (v) => v.state?.question);
    return view;
  };
  return { post, browser, headers };
}

test('the page is public, and everything else needs the token', async (t) => {
  const { start, home } = await setup(t);
  const { base, token, headers } = await start();

  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.ok(!(await page.text()).includes(token));
  for (const file of ['/page.js', '/page.css']) assert.equal((await fetch(base + file)).status, 200);

  for (const [url, method] of [['/events', 'GET'], ['/sessions', 'GET'], ['/send', 'POST'],
    ['/answer', 'POST'], ['/interrupt', 'POST'], ['/open', 'POST']]) {
    for (const authorization of [undefined, 'Bearer wrong', `Basic ${token}`]) {
      const res = await fetch(base + url, { method, headers: authorization ? { authorization } : {} });
      assert.equal(res.status, 401, `${method} ${url} with ${authorization}`);
    }
  }
  assert.equal((await fetch(`${base}/send`, { method: 'POST', headers, body: 'not json' })).status, 400);
  assert.equal(fs.statSync(path.join(home, 'web-token')).mode & 0o777, 0o600);
});

test('with no --host it listens on every address, and --host narrows that', async (t) => {
  const { start } = await setup(t);
  // Any 127.x address reaches a server on every address, and only 127.0.0.1
  // reaches one that was given it. So this needs no network.
  const other = (base) => `http://127.0.0.2:${new URL(base).port}/`;
  assert.equal((await fetch(other((await start([], {}, { network: true })).base))).status, 200);
  await assert.rejects(fetch(other((await start()).base)));
});

test('a conversation carries on between messages and is shown to a second browser', async (t) => {
  const { provider, start } = await setup(t);
  const { post, browser } = await start();
  const view = await (await browser()).ready();
  provider.respond({ chunks: textChunks('the **first** answer') }).respond({ chunks: textChunks('the second') });

  assert.equal(await post('/send', { text: 'one' }), 200);
  await view.until('answered', (v) => /the first answer/.test(v.text));
  await view.ready();
  assert.equal(await post('/send', { text: 'two' }), 200);
  await view.until('answered again', (v) => /the second/.test(v.text));
  assert.deepEqual(provider.lastRequest.body.messages.filter((m) => m.role !== 'system').map((m) => m.content),
    ['one', 'the **first** answer', 'two']);

  const late = await (await browser()).ready();
  assert.match(late.text, /\[one\][^]*the first answer[^]*\[two\][^]*the second/);
});

test('a tool waits for permission from the browser, and a late answer counts for nothing', async (t) => {
  const { provider, root, start } = await setup(t);
  const { post, browser } = await start();
  const view = await (await browser()).ready();
  provider.respond(toolCall('write', { path: 'a.txt', content: 'hello\n' })).respond({ chunks: textChunks('written') })
    .respond(toolCall('write', { path: 'b.txt', content: 'hello\n' })).respond({ chunks: textChunks('left alone') });

  await post('/send', { text: 'write a' });
  await view.asked();
  const { id, question, choices } = view.state.question;
  assert.equal(question, 'allow?');
  assert.deepEqual(choices, ['allow', 'deny', 'always']);
  assert.match(view.text, /a\.txt/);
  assert.equal(fs.existsSync(path.join(root, 'a.txt')), false, 'nothing is written before the answer');
  assert.equal(await post('/answer', { id, choice: 'sure' }), 409);
  assert.equal(await post('/answer', { id, choice: 'allow' }), 200);
  await view.until('written', (v) => /written/.test(v.text));
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'hello\n');

  await view.ready();
  await post('/send', { text: 'write b' });
  await view.asked();
  assert.equal(await post('/answer', { id, choice: 'allow' }), 409, 'that was the question before');
  assert.equal(await post('/answer', { id: view.state.question.id, choice: 'deny' }), 200);
  await view.until('refused', (v) => /left alone/.test(v.text));
  assert.equal(fs.existsSync(path.join(root, 'b.txt')), false);
});

test('stopping a task keeps the conversation, and a busy session takes no message', async (t) => {
  const { provider, start } = await setup(t);
  const { post, browser } = await start();
  const view = await (await browser()).ready();
  assert.equal(await post('/interrupt'), 409, 'nothing to stop yet');
  provider.respond({ hang: true });
  await post('/send', { text: 'wait' });
  await view.until('working', (v) => v.state.phase === 'working');
  assert.equal(await post('/send', { text: 'and this' }), 409);
  assert.equal(await post('/interrupt'), 200);
  await view.until('interrupted', (v) => /interrupted/.test(v.text));
  await view.ready();

  provider.respond({ chunks: textChunks('still here') });
  await post('/send', { text: 'go on' });
  await view.until('answered', (v) => /still here/.test(v.text));
  assert.ok(provider.lastRequest.body.messages.some((m) => m.content === 'wait'));
});

test('slash commands work, /rewind gives the prompt back, and /exit begins again', async (t) => {
  const { provider, start } = await setup(t);
  const { post, browser } = await start();
  const view = await (await browser()).ready();
  await post('/send', { text: '/turns 7' });
  await view.until('set', (v) => /a task may take 7 turns/.test(v.text));
  provider.respond({ chunks: textChunks('ok') });
  await view.ready();
  await post('/send', { text: 'a task' });
  await view.until('done', (v) => /\[a task\][^]*ok/.test(v.text) && v.state.phase === 'ready');
  await post('/send', { text: '/rewind' });
  await view.until('given back', (v) => v.prefill === 'a task');

  await view.ready();
  const before = view.resets;
  await post('/send', { text: '/exit' });
  await view.until('begun again', (v) => v.resets > before && v.state.phase === 'ready');
  assert.doesNotMatch(view.text, /a task may take/);
});

test('an earlier session can be opened, from this workspace only', async (t) => {
  const { provider, home, start } = await setup(t);
  const { post, browser, base, headers } = await start();
  const view = await (await browser()).ready();
  provider.respond({ chunks: textChunks('blue') });
  await post('/send', { text: 'pick a colour' });
  await view.until('answered', (v) => /blue/.test(v.text) && v.state.phase === 'ready');

  const elsewhere = '20200101T000000-other';
  fs.writeFileSync(path.join(home, 'sessions', `${elsewhere}.jsonl`), [
    { type: 'session', id: elsewhere, root: '/elsewhere' }, { type: 'turn', n: 1, prompt: 'x' },
  ].map((r) => `${JSON.stringify(r)}\n`).join(''));

  let resets = view.resets;
  assert.equal(await post('/open', { id: null }), 200);
  await view.until('new', (v) => v.resets > resets && v.state.phase === 'ready');
  assert.doesNotMatch(view.text, /blue/);

  const kept = await (await fetch(`${base}/sessions`, { headers })).json();
  assert.deepEqual(kept.map((s) => s.summary), ['pick a colour']);
  for (const id of [elsewhere, '../web-token', 7, undefined]) {
    assert.equal(await post('/open', { id }), 409, `${id}`);
  }

  resets = view.resets;
  assert.equal(await post('/open', { id: kept[0].id }), 200);
  await view.until('opened', (v) => v.resets > resets && v.state.phase === 'ready');
  assert.match(view.text, /\[pick a colour\][^]*blue[^]*resumed/);
  provider.respond({ chunks: textChunks('navy') });
  await post('/send', { text: 'darker' });
  await view.until('answered', (v) => /navy/.test(v.text));
  assert.ok(provider.lastRequest.body.messages.some((m) => m.content === 'blue'), 'the model has it too');
});

test('opening another session while a question waits leaves the question unanswered', async (t) => {
  const { provider, root, start } = await setup(t);
  const { post, browser } = await start();
  const view = await (await browser()).ready();
  provider.respond(toolCall('write', { path: 'a.txt', content: 'x' }));
  await post('/send', { text: 'write' });
  await view.asked();
  const before = view.resets;
  assert.equal(await post('/open', { id: null }), 200);
  await view.until('new', (v) => v.resets > before && v.state.phase === 'ready');
  assert.equal(view.state.question, null);
  assert.equal(fs.existsSync(path.join(root, 'a.txt')), false);
});

test('the token outlives a restart, and Ctrl-C ends the server', async (t) => {
  const { start } = await setup(t);
  const first = await start();
  await (await first.browser()).ready();
  first.child.kill('SIGINT');
  assert.equal(await first.ended, 0);
  assert.equal((await start()).token, first.token);
});

test('PEASANT_WEB_BACKLOG decides how much a late browser is shown', async (t) => {
  const { start } = await setup(t);
  const { post, browser } = await start([], { PEASANT_WEB_BACKLOG: '1000' });
  const view = await (await browser()).ready();
  for (const word of ['first', 'second', 'third']) {
    await post('/send', { text: `/nothing ${word} ${'x'.repeat(600)}` });
    await view.until('refused', (v) => v.text.split('unknown command').length > ['first', 'second', 'third'].indexOf(word) + 1);
    await view.ready();
  }
  const late = await (await browser()).ready();
  assert.doesNotMatch(late.text, /first/);
  assert.match(late.text, /third/);
  assert.match(view.text, /first/, 'a browser that was there has it all');
});

test('a listener that leaves is sent nothing more', () => {
  const channel = new Channel({ workspace: '/w', limit: 100 });
  const seen = [];
  const leave = channel.subscribe((e) => seen.push(e.type));
  channel.user('a');
  leave();
  channel.user('b');
  assert.deepEqual(seen, ['reset', 'user']);
});

test('styles carry from one write to the next, and unknown escapes disappear', () => {
  const read = spanReader();
  assert.deepEqual(read('a\x1b[1m\x1b[33mb'), [{ text: 'a', styles: [] }, { text: 'b', styles: ['bold', 'yellow'] }]);
  assert.deepEqual(read('c\x1b[0md\x1b[38;5;9me'), [
    { text: 'c', styles: ['bold', 'yellow'] }, { text: 'd', styles: [] }, { text: 'e', styles: [] }]);
});
