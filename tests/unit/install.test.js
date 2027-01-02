// install.sh, run for real against a home directory made for the purpose.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO } from '../guard/lib/scan.js';
import { loadCommands } from '../../src/cli/commands.js';

const SCRIPT = path.join(REPO, 'install.sh');
const COMMANDS = fs.readdirSync(path.join(REPO, 'examples/commands')).filter((f) => f.endsWith('.md'));
const shipped = (name) => fs.readFileSync(path.join(REPO, 'examples/commands', name), 'utf8');

// A PATH with node and the system's tools and no peasant. A space in the home,
// because an unquoted variable in a shell script works until there is one.
function machine(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'peasant-install-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'my home');
  const tools = path.join(root, 'tools');
  fs.mkdirSync(home);
  fs.mkdirSync(tools);
  fs.symlinkSync(process.execPath, path.join(tools, 'node'));
  const base = { HOME: home, PATH: `${tools}:/usr/bin:/bin` };
  return {
    root, home, tools,
    config: path.join(home, '.config/peasant'),
    link: path.join(home, '.local/bin/peasant'),
    run: (env = {}, args = []) => spawnSync('/bin/sh', [SCRIPT, ...args], { cwd: root, env: { ...base, ...env }, encoding: 'utf8' }),
  };
}

test('install.sh can be run from a clone', (t) => {
  assert.ok(fs.statSync(SCRIPT).mode & 0o111, 'install.sh is not executable -- chmod +x install.sh');
  const r = spawnSync('git', ['check-ignore', '-q', 'install.sh'], { cwd: REPO });
  if (r.error) return t.skip('git not available to evaluate .gitignore');
  assert.notEqual(r.status, 0, '.gitignore excludes install.sh');
});

test('a first install gives settings, every command and a launcher that runs', (t) => {
  const m = machine(t);
  const r = m.run();
  assert.equal(r.status, 0, r.stderr);

  const env = path.join(m.config, '.env');
  assert.equal(fs.readFileSync(env, 'utf8'), fs.readFileSync(path.join(REPO, 'example.env'), 'utf8'));
  assert.equal(fs.statSync(env).mode & 0o077, 0, 'others can read the file that will hold keys');

  // As peasant itself finds them.
  const found = loadCommands({ env: {}, root: m.root, home: m.home });
  assert.deepEqual([...found.keys()].sort(), COMMANDS.map((f) => f.replace('.md', '')).sort());

  const version = spawnSync(m.link, ['--version'], { env: { HOME: m.home, PATH: `${m.tools}:/usr/bin:/bin` }, encoding: 'utf8' });
  assert.equal(version.status, 0, version.stderr);
  assert.match(r.stdout, /not on your PATH/);
});

test('a second run changes nothing', (t) => {
  const m = machine(t);
  m.run();
  const before = fs.readdirSync(m.home, { recursive: true }).sort();
  const r = m.run();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(m.home, { recursive: true }).sort(), before);
  assert.doesNotMatch(r.stdout, /created|installed|updated|linked /);
});

test('settings are never touched, and a changed command is replaced with its old copies kept', (t) => {
  const m = machine(t);
  m.run();
  const env = path.join(m.config, '.env');
  const song = path.join(m.config, 'commands/song.md');
  const mine = path.join(m.config, 'commands/mine.md');
  fs.writeFileSync(env, 'GROQ_API_KEY=mine\n');
  fs.writeFileSync(mine, 'my own');
  for (const text of ['first edit', 'second edit']) {
    fs.writeFileSync(song, text);
    const r = m.run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /updated +\/song /);
    assert.equal(fs.readFileSync(song, 'utf8'), shipped('song.md'));
  }
  assert.equal(fs.readFileSync(`${song}.bak`, 'utf8'), 'first edit');
  assert.equal(fs.readFileSync(`${song}.bak2`, 'utf8'), 'second edit');
  assert.equal(fs.readFileSync(env, 'utf8'), 'GROQ_API_KEY=mine\n');
  assert.equal(fs.readFileSync(mine, 'utf8'), 'my own');
  assert.ok(!loadCommands({ env: {}, root: m.root, home: m.home }).has('song.md'), 'a backup became a command');
});

test('PEASANT_HOME and XDG_CONFIG_HOME decide where the files go', (t) => {
  for (const [env, dir] of [[{ PEASANT_HOME: '~/p' }, 'p'], [{ XDG_CONFIG_HOME: 'XDG' }, 'x/peasant']]) {
    const m = machine(t);
    if (env.XDG_CONFIG_HOME) env.XDG_CONFIG_HOME = path.join(m.home, 'x');
    const r = m.run(env);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(path.join(m.home, dir, '.env')));
    assert.ok(fs.existsSync(path.join(m.home, dir, 'commands/song.md')));
    assert.ok(!fs.existsSync(m.config));
  }
});

test('another program called peasant is left alone and reported', (t) => {
  const m = machine(t);
  fs.mkdirSync(path.dirname(m.link), { recursive: true });
  fs.writeFileSync(m.link, '#!/bin/sh\n', { mode: 0o755 });
  const r = m.run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /NOT LINKED/);
  assert.equal(fs.readFileSync(m.link, 'utf8'), '#!/bin/sh\n');
  assert.ok(fs.existsSync(path.join(m.config, 'commands/song.md')), 'the rest was still done');
});

test('a link to a checkout that has moved is mended, and one already on the PATH is enough', (t) => {
  const moved = machine(t);
  fs.mkdirSync(path.dirname(moved.link), { recursive: true });
  fs.symlinkSync('/nowhere/peasant', moved.link);
  assert.equal(moved.run().status, 0);
  assert.equal(fs.realpathSync(moved.link), fs.realpathSync(path.join(REPO, 'peasant')));

  const ready = machine(t);
  fs.symlinkSync(path.join(REPO, 'peasant'), path.join(ready.tools, 'peasant'));
  const r = ready.run();
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(ready.link));
});

test('no node, or a stray argument, stops before anything is written', (t) => {
  const m = machine(t);
  const bare = path.join(m.root, 'bare');
  fs.mkdirSync(bare);
  for (const tool of ['dirname']) fs.symlinkSync(`/usr/bin/${tool}`, path.join(bare, tool));
  const r = m.run({ PATH: bare });
  assert.equal(r.status, 127);
  assert.match(r.stderr, /node is not on the PATH/);
  assert.equal(m.run({}, ['--force']).status, 2);
  assert.deepEqual(fs.readdirSync(m.home), []);
});
