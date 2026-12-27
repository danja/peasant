import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { taskTools } from '../../src/mcp/task-tools.js';
import { closeServers } from '../../src/mcp/connect.js';
import { Policy } from '../../src/permission/Policy.js';
import { loadServers } from '../../src/mcp/config.js';
import { exportTool } from '../../src/jiggy/export.js';
import { translate } from '../../src/jiggy/translate.js';

const server = {
  command: process.execPath,
  args: [fileURLToPath(new URL('./lib/fake-mcp-stdio.js', import.meta.url))],
};

function setup(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'peasant-routing-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  fs.writeFileSync(path.join(cwd, 'mcp.json'), JSON.stringify({ mcpServers: {
    dim: { ...server, when: ['my notes'], localOnly: true, alwaysAllow: ['Write.Thing'] },
    audio: { ...server, when: ['dance music'], tools: ['Write.Thing'] },
  } }));
  return { cwd, env: { PEASANT_HOME: cwd }, builtins: [], policy: new Policy(),
    onReady() {}, onFailure(f) { assert.fail(f.error); } };
}

test('a session can switch between ordinary, private, music and mixed work', async t => {
  const cfg = setup(t);
  const box = await taskTools(cfg);
  t.after(() => closeServers(box.mcpClients));
  const names = () => box.tools.map(tool => tool.name);
  await box.prepareTools('dimension this drawing');
  assert.deepEqual(names(), ['select_mcp']);
  assert.equal(box.mcpClients.length, 0);
  await box.prepareTools('Search MY notes.');
  assert.equal(box.mcpClients.length, 1);
  assert.ok(box.tools[1].localOnly);
  assert.equal(cfg.policy.decide(box.tools[2]), 'allow');
  await box.prepareTools('make dance-music');
  assert.deepEqual(names(), ['select_mcp', 'mcp_audio_write_thing']);
  assert.equal(cfg.policy.decide(box.tools[1]), 'ask');
  await box.tools[0].invoke({ servers: ['dim'] }, {});
  assert.ok(names().includes('mcp_dim_echo_text'));
  await box.prepareTools('Explain this function');
  assert.deepEqual(names(), ['select_mcp']);
  await box.prepareTools('Compare DIM and audio');
  assert.equal(box.mcpClients.length, 2);
  assert.equal(names().length, 4);
  await assert.rejects(box.tools[0].invoke({ servers: ['unknown'] }, {}), /listed/);
});

test('explicit selection restricts discovery, even if a prompt names another service', async t => {
  const cfg = setup(t);
  const box = await taskTools({ ...cfg, selected: new Set(['dim']) });
  t.after(() => closeServers(box.mcpClients));
  await box.prepareTools('audio');
  assert.deepEqual(box.tools.map(t => t.server), ['dim', 'dim']);
  assert.equal(loadServers({ ...cfg, selected: new Set() }).servers.size, 0);
});

test('project-defined services still need approval when selected during a task', async t => {
  const cfg = setup(t);
  fs.mkdirSync(path.join(cfg.cwd, '.peasant'));
  fs.writeFileSync(path.join(cfg.cwd, '.peasant/mcp.json'), JSON.stringify({
    mcpServers: { custom: { ...server, when: ['index'] } },
  }));
  const failures = [];
  const box = await taskTools({ ...cfg, onFailure: f => failures.push(f), approve: async () => false });
  await box.prepareTools('index');
  assert.match(failures[0].error, /refused/);
  assert.equal(box.mcpClients.length, 0);
});

test('Jiggy export checks every path before reading the session or loading Jiggy', async t => {
  const { cwd: root, policy } = setup(t);
  assert.equal(policy.decide(exportTool), 'ask');
  for (const arg of ['session', 'destination', 'intent']) {
    await assert.rejects(exportTool.invoke({ session: 'mcp.json', destination: 'out', [arg]: '..' }, { root }), /outside/);
  }
  assert.ok(!fs.existsSync(path.join(root, 'out')));
});

test('Jiggy translation preserves clip offsets, stepped tempo, MIDI channel and automation', () => {
  const project = {
    tracks: [{ id: 'a', channel: { gain: 1, pan: 0, muted: false, soloed: false } }],
    nodes: [], sends: [], launcherClips: [], markers: [], regions: [],
    transport: { beatsPerBar: 4, beatUnit: 4, signaturePoints: [],
      tempoPoints: [{ atBeat: 0, bpm: 120 }, { atBeat: 4, bpm: 60 }] },
    envelopes: [{ target: { kind: 'masterPan' }, points: [{ atBeat: 4, value: 1, curve: 'step' }] }],
    master: { gain: 1, pan: 0, muted: false },
    clips: [
      { id: 'a1', track: 'a', kind: 'audio', source: 'https://test.invalid/a.wav', startBeat: 2, lengthBeats: 4, muted: false, offsetSeconds: .25 },
      { id: 'a2', track: 'a', kind: 'midi', startBeat: 0, lengthBeats: 4, muted: true,
        notes: [{ pitch: 60, velocity: 100, startBeat: 0, lengthBeats: 1 }] },
    ],
  };
  const src = { project, iri: 'https://test.invalid/', media: new Map([['a.wav', new Uint8Array(8)]]) };
  const { text } = translate(src, { a: 9 });
  for (const line of ['LENGTH 3', 'SOFFS 0.25', 'PT 2 -1 1', 'E 0 99 3c 64', 'E 960 89 3c 00']) assert.ok(text.includes(line), line);
  assert.throws(() => translate({ ...src, media: new Map() }), /Missing audio/);
});

test('song RDF guide is available offline and leaves unrelated turns', async t => {
  const cfg = setup(t);
  const old = process.env.JIGGY_HOME;
  t.after(() => {
    if (old === undefined) delete process.env.JIGGY_HOME;
    else process.env.JIGGY_HOME = old;
  });
  process.env.JIGGY_HOME = cfg.cwd;
  fs.mkdirSync(path.join(cfg.cwd, 'docs'));
  fs.writeFileSync(path.join(cfg.cwd, 'docs/song-rdf.md'), 'Guide');
  fs.writeFileSync(path.join(cfg.cwd, 'mcp.json'), JSON.stringify({ mcpServers: {
    jiggy: { command: path.join(cfg.cwd, 'missing'), integration: 'jiggy', when: ['session.ttl'] },
  } }));
  const failures = [];
  const box = await taskTools({ ...cfg, onFailure: f => failures.push(f) });
  await box.prepareTools('explain session.ttl');
  assert.equal(failures.length, 1);
  const guide = box.tools.find(tool => tool.name === 'jiggy_format');
  assert.equal(await guide.invoke({}, {}), 'Guide');
  await box.prepareTools('review my code');
  assert.deepEqual(box.tools.map(tool => tool.name), ['select_mcp']);
});
