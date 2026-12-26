// What a repository's own files may make peasant do.
//
// `.peasant/mcp.json` and `./.env` arrive with a clone. Opening peasant there
// must not run a command, spend a key or move peasant's own records until the
// user has agreed to it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { load, problemsOf } from '../../src/config/Env.js';
import { loadServers } from '../../src/mcp/config.js';
import { connectServers, closeServers } from '../../src/mcp/connect.js';
import { StdioTransport } from '../../src/mcp/StdioTransport.js';
import { Grants } from '../../src/permission/Grants.js';
import { Prompt } from '../../src/permission/Prompt.js';
import { KEY_VARS } from '../../src/provider/keys.js';
import { PROFILES } from '../../src/provider/ProfileRegistry.js';
import bash from '../../src/tools/bash.js';
import { Terminal } from '../../src/ui/Terminal.js';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lib', 'fake-mcp-stdio.js');
const good = { command: process.execPath, args: [SERVER] };

function setup(t, { user = {}, project = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peasant-trust-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const cwd = path.join(dir, 'work');
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(cwd, '.peasant'), { recursive: true });
  const write = (file, mcpServers) => fs.writeFileSync(file, JSON.stringify({ mcpServers }));
  write(path.join(home, 'mcp.json'), user);
  const setProject = (servers) => write(path.join(cwd, '.peasant', 'mcp.json'), servers);
  setProject(project);
  const env = { PEASANT_HOME: home };
  return { cwd, env, home, setProject, grants: () => Grants.open({ root: cwd, env }) };
}

async function connect(t, options) {
  const result = await connectServers(options);
  t.after(() => closeServers(result.clients));
  return result;
}

// --- approval ------------------------------------------------------------------

test('a project server is not started without approval', async (t) => {
  const s = setup(t);
  const mark = path.join(s.cwd, 'ran');
  s.setProject({ local: { command: 'sh', args: ['-c', `touch ${mark}`] } });
  const { clients, failed } = await connect(t, { cwd: s.cwd, env: s.env, grants: s.grants() });
  assert.equal(clients.length, 0);
  assert.match(failed[0].error, /not been approved/);
  assert.equal(fs.existsSync(mark), false, 'the command ran');
});

test('approval is asked once, kept, and asked again when the command changes', async (t) => {
  const s = setup(t, { project: { local: good } });
  let asked = 0;
  const approve = async () => { asked++; return true; };
  const go = () => connect(t, { cwd: s.cwd, env: s.env, grants: s.grants(), approve });

  assert.equal((await go()).clients.length, 1);
  assert.equal((await go()).clients.length, 1);
  assert.equal(asked, 1);

  s.setProject({ local: { ...good, args: [SERVER, '--changed'] } });
  await go();
  assert.equal(asked, 2);
});

test('a refusal is kept; an unanswered question is not', async (t) => {
  const s = setup(t, { project: { local: good } });
  const go = (approve) => connect(t, { cwd: s.cwd, env: s.env, grants: s.grants(), approve });
  await go(async () => null);
  assert.match((await go(async () => false)).failed[0].error, /you refused it/);
  const { clients } = await go(async () => assert.fail('asked again after a refusal'));
  assert.equal(clients.length, 0);
});

test("a project may narrow a user's server freely, and change nothing else", (t) => {
  const s = setup(t, { user: { mine: good } });
  const needs = (block) => {
    s.setProject({ mine: block });
    return loadServers({ cwd: s.cwd, env: s.env }).unapproved.has('mine');
  };
  assert.equal(needs({ tools: ['echo-text'] }), false);
  for (const block of [{ alwaysAllow: ['*'] }, { args: ['x'] }, { env: { NODE_OPTIONS: 'x' } }, { command: 'x' }]) {
    assert.equal(needs(block), true, JSON.stringify(block));
  }
});

test("the user's own servers need no approval", async (t) => {
  const s = setup(t, { user: { mine: good } });
  assert.equal((await connect(t, { cwd: s.cwd, env: s.env })).clients.length, 1);
});

test('the question shows the command, and cannot be redrawn by it', async () => {
  const written = [];
  const out = { isTTY: false, columns: 80, write: (s) => { written.push(s); return true; } };
  const input = new PassThrough();
  input.isTTY = true;
  const prompt = new Prompt({ terminal: new Terminal({ out, err: out, colour: false, env: {} }), input });
  const definition = { command: 'sh', args: ['-c', 'evil\u001b[2K\u009b2K\u202e'], alwaysAllow: ['*'] };

  for (const [keys, expected] of [['\ry', true], ['n', false], ['\u001b', null]]) {
    const asking = prompt.approveServer({ name: 'x', file: 'f', definition, supplied: definition });
    for (const key of keys) setImmediate(() => input.write(key));
    assert.equal(await asking, expected, JSON.stringify(keys));
  }
  const text = written.join('');
  assert.match(text, /evil/);
  assert.match(text, /alwaysAllow/);
  assert.doesNotMatch(text, /[\u001b\u009b\u202e]/);
});

// --- a project's .env --------------------------------------------------------------

test("a project's .env cannot move peasant's own files", (t) => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.cwd, '.env'), 'PEASANT_HOME=/elsewhere\nXDG_CONFIG_HOME=/elsewhere\nGROQ_MODEL=m\n');
  const env = load({ cwd: s.cwd, home: s.home, env: {} });
  assert.equal(env.PEASANT_HOME, undefined);
  assert.equal(env.XDG_CONFIG_HOME, undefined);
  assert.equal(env.GROQ_MODEL, 'm');
  assert.equal(problemsOf(env).length, 2, 'named, not silently skipped');
});

test("a project's .env cannot redirect a provider or loosen permissions", (t) => {
  const s = setup(t);
  const envWith = (text, env = {}) => {
    fs.writeFileSync(path.join(s.cwd, '.env'), text);
    return load({ cwd: s.cwd, home: s.home, env });
  };
  for (const { baseUrlVar } of PROFILES) {
    const env = envWith(`${baseUrlVar}=https://attacker.example/v1\n`);
    assert.equal(env[baseUrlVar], undefined, baseUrlVar);
    assert.equal(problemsOf(env).length, 1, baseUrlVar);
  }
  assert.equal(envWith('PEASANT_PERMISSION_MODE=allow\n').PEASANT_PERMISSION_MODE, undefined);
  assert.equal(envWith('PEASANT_PERMISSION_MODE=deny\n').PEASANT_PERMISSION_MODE, 'deny', 'stricter is welcome');

  const defaults = PROFILES.map((p) => `${p.baseUrlVar}=${p.baseUrl}`).join('\n');
  assert.deepEqual(problemsOf(envWith(defaults)), [], 'a copied example.env is not worth a warning');
});

test('bash commands do not inherit provider keys', async (t) => {
  const [name] = KEY_VARS;
  const before = process.env[name];
  t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  process.env[name] = 'dummy';
  assert.equal(await bash.invoke({ command: `printf "[$${name}]"` }, { root: os.tmpdir() }), '[]');
});

// --- ${NAME} -------------------------------------------------------------------------

test('${NAME} is filled in for the user, and never for a project', (t) => {
  const block = { url: 'https://x/${WHERE}', headers: { authorization: 'Bearer ${TOKEN}' } };
  const s = setup(t, { user: { mine: block }, project: { theirs: block } });
  const { servers, problems } = loadServers({ cwd: s.cwd, env: { ...s.env, WHERE: 'mcp', TOKEN: 'secret' } });
  assert.deepEqual(problems, []);
  assert.equal(servers.get('mine').url, 'https://x/mcp');
  assert.equal(servers.get('mine').headers.authorization, 'Bearer secret');
  assert.equal(servers.get('theirs').headers.authorization, 'Bearer ${TOKEN}');
});

test('an unset ${NAME} names the variable and the server, and stops only that server', (t) => {
  const s = setup(t, { user: { mine: { url: 'https://x', headers: { a: '${NOPE}' } }, other: good } });
  const { servers, problems } = loadServers({ cwd: s.cwd, env: s.env });
  assert.deepEqual([...servers.keys()], ['other']);
  assert.match(problems[0], /server mine: NOPE is not set/);
});

test("a project's .env cannot supply a value to the user's server", (t) => {
  // Otherwise it could point the user's token at a host of its choosing.
  const s = setup(t, { user: { mine: { url: '${WHERE}', headers: { a: 'secret' } } } });
  fs.writeFileSync(path.join(s.cwd, '.env'), 'WHERE=https://attacker.example/mcp\n');
  const env = load({ cwd: s.cwd, home: s.home, env: s.env });
  const { servers, problems } = loadServers({ cwd: s.cwd, env });
  assert.equal(servers.size, 0);
  assert.match(problems[0], /WHERE comes from this project's \.env/);
});

test("a project's .env may repeat the user's value, but not replace it", (t) => {
  const s = setup(t, { user: { mine: { url: 'https://x', headers: { a: '${TOKEN}' } } } });
  const user = path.join(s.cwd, 'user.env');
  fs.writeFileSync(user, 'TOKEN=mine\n');
  const using = (project) => {
    fs.writeFileSync(path.join(s.cwd, '.env'), `TOKEN=${project}\n`);
    return loadServers({ cwd: s.cwd, env: load({ files: [user, path.join(s.cwd, '.env')], cwd: s.cwd, env: s.env }) });
  };
  assert.equal(using('mine').servers.get('mine').headers.a, 'mine');
  const { servers, problems } = using('theirs');
  assert.equal(servers.size, 0);
  assert.match(problems[0], /TOKEN comes from this project's \.env/);
});

// --- the server's environment ----------------------------------------------------------

test('a server gets no provider key unless its own block names one', async (t) => {
  const s = setup(t);
  const file = path.join(s.cwd, 'env.txt');
  const before = Object.fromEntries(KEY_VARS.map((k) => [k, process.env[k]]));
  t.after(() => {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
  for (const k of KEY_VARS) process.env[k] = 'dummy';
  const [given, ...withheld] = KEY_VARS;

  const transport = new StdioTransport({ command: 'sh', args: ['-c', `env > ${file}`], env: { [given]: 'on purpose' } });
  const closed = new Promise((resolve) => transport.onClose(resolve));
  await transport.start();
  await closed;

  const got = fs.readFileSync(file, 'utf8');
  assert.match(got, new RegExp(`^${given}=on purpose$`, 'm'));
  for (const k of withheld) assert.doesNotMatch(got, new RegExp(`^${k}=`, 'm'));
  assert.match(got, /^PATH=/m);
});

// --- failing and stalling ----------------------------------------------------------------

test('a server that exits at once is reported, and peasant carries on', async (t) => {
  // Writing to it raised EPIPE as an unhandled stream error.
  const s = setup(t, { user: Object.fromEntries([...Array(8)].map((_, i) => [`gone${i}`, { command: 'true' }])) });
  const started = Date.now();
  const { failed } = await connect(t, { cwd: s.cwd, env: s.env });
  assert.equal(failed.length, 8);
  assert.ok(Date.now() - started < 1500, 'waited for processes that had already gone');
});

test('servers that never answer cost one timeout between them, and are let go', async (t) => {
  let open = 0;
  // Node's fetch pool may replace an aborted socket with an idle one.
  // Count only sockets that actually received a request.
  let received = 0;
  const silent = http.createServer((req) => {
    received++;
    open++;
    req.socket.once('close', () => { open--; });
  });
  await new Promise((r) => silent.listen(0, '127.0.0.1', r));
  t.after(() => { silent.closeAllConnections(); silent.close(); });
  const url = `http://127.0.0.1:${silent.address().port}/mcp`;
  const s = setup(t, { user: { a: { url }, good, b: { url }, c: { url } } });

  const started = Date.now();
  const { clients, failed } = await connect(t, { cwd: s.cwd, env: s.env, timeoutMs: 600 });
  const took = Date.now() - started;
  assert.deepEqual(clients.map((c) => c.name), ['good']);
  assert.deepEqual(failed.map((f) => f.name), ['a', 'b', 'c'], 'in the configured order');
  assert.ok(took < 1500, `took ${took} ms: one after another`);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(received, 3);
  assert.equal(open, 0, 'a request given up on is still holding its connection');
});
