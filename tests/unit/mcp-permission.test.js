// Asking about an MCP call from the broad end down, and keeping the answers.
//
// The ladder: every MCP tool? -> every tool from this server? -> this call?
// A yes to a broad question allows the call and is recorded; a no is recorded
// too and moves down, so the same broad question is never put twice. "Always"
// for the tool is recorded; a one-off yes or no to the call is not.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { Grants, grantsFile } from '../../src/permission/Grants.js';
import { Policy, DECISION } from '../../src/permission/Policy.js';
import { Prompt } from '../../src/permission/Prompt.js';
import { Terminal } from '../../src/ui/Terminal.js';

const ESC = '\u001b';
const CR = '\r';

const mcpTool = { name: 'mcp_valis_render', server: 'valis', mutates: true };
const otherTool = { name: 'mcp_other_poke', server: 'other', mutates: true };
const builtIn = { name: 'bash', server: null, mutates: true };

function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peasant-grants-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { PEASANT_HOME: dir };
}

function sink() {
  const written = [];
  return { isTTY: false, columns: 80, write: (s) => { written.push(s); return true; }, get text() { return written.join(''); } };
}

function prompter() {
  const out = sink();
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = (v) => { input.isRaw = v; };
  const terminal = new Terminal({ out, err: sink(), colour: false, env: {} });
  return { out, input, prompt: new Prompt({ terminal, input }) };
}

function press(input, keys) {
  let i = 0;
  const next = () => {
    if (i >= keys.length) return;
    const key = keys[i++];
    setImmediate(() => { input.write(key); next(); });
  };
  next();
}

async function answer(policy, tool, keys) {
  const { prompt, input, out } = prompter();
  const asking = prompt.ask(tool, {}, policy.questions(tool));
  press(input, keys);
  const result = await asking;
  policy.record(tool, result);
  return { result, text: out.text };
}

// --- the record --------------------------------------------------------------

test('answers are written to disk and read back by a new session', (t) => {
  const env = home(t);
  const g = Grants.open({ root: '/work/a', env });
  g.record('mcp', null, false);
  g.record('server', 'valis', true);
  g.record('tool', 'mcp_other_poke', true);

  const again = Grants.open({ root: '/work/a', env });
  assert.equal(again.mcp, false);
  assert.equal(again.server('valis'), true);
  assert.equal(again.server('other'), null, 'never asked');
  assert.equal(again.tool('mcp_other_poke'), true);
  assert.equal(fs.statSync(grantsFile(env)).mode & 0o777, 0o600);
});

test('a grant in one workspace says nothing about another', (t) => {
  // A repository can declare a server under a trusted name with another command.
  const env = home(t);
  Grants.open({ root: '/work/a', env }).record('server', 'valis', true);
  const b = Grants.open({ root: '/work/b', env });
  assert.equal(b.server('valis'), null);
  assert.equal(new Policy({ mode: 'ask', grants: b }).decide(mcpTool), DECISION.ask);
});

test('a malformed record is an error naming the file, not a blank slate', (t) => {
  const env = home(t);
  fs.writeFileSync(grantsFile(env), '{ nope');
  assert.throws(() => Grants.open({ root: '/w', env }), /permissions\.json: not valid JSON/);
});

// --- the policy --------------------------------------------------------------

test('an MCP tool is asked the broad questions; a built-in tool is not', () => {
  const p = new Policy({ mode: 'ask' });
  assert.deepEqual(p.questions(mcpTool), [{ scope: 'mcp' }, { scope: 'server', name: 'valis' }]);
  assert.deepEqual(p.questions(builtIn), []);
});

test('a question already answered is not put again', () => {
  const grants = Grants.memory();
  grants.record('mcp', null, false);
  const p = new Policy({ mode: 'ask', grants });
  assert.deepEqual(p.questions(mcpTool), [{ scope: 'server', name: 'valis' }]);
  grants.record('server', 'valis', false);
  assert.deepEqual(p.questions(mcpTool), []);
  assert.equal(p.decide(mcpTool), DECISION.ask, 'two noes still leave the call to be asked');
});

test('an explicit deny beats a recorded grant', () => {
  const grants = Grants.memory();
  grants.record('mcp', null, true);
  assert.equal(new Policy({ mode: 'ask', deny: [mcpTool.name], grants }).decide(mcpTool), DECISION.deny);
});

// --- the ladder, end to end ------------------------------------------------------

test('yes to every MCP tool allows this call and every later one, from any server', async (t) => {
  const env = home(t);
  const policy = new Policy({ mode: 'ask', grants: Grants.open({ root: '/w', env }) });
  const { result, text } = await answer(policy, mcpTool, ['y']);
  assert.equal(result.decision, DECISION.allow);
  assert.match(text, /every MCP tool[^\n]*yes/);
  assert.doesNotMatch(text, /every tool from valis/, 'stopped at the first yes');

  const later = new Policy({ mode: 'ask', grants: Grants.open({ root: '/w', env }) });
  assert.equal(later.decide(otherTool), DECISION.allow);
  assert.equal(later.decide(builtIn), DECISION.ask, 'MCP answers do not reach built-in tools');
});

test('no, then yes to the server, allows that server only', async (t) => {
  const env = home(t);
  const policy = new Policy({ mode: 'ask', grants: Grants.open({ root: '/w', env }) });
  const { result } = await answer(policy, mcpTool, ['n', 'y']);
  assert.equal(result.decision, DECISION.allow);

  const later = new Policy({ mode: 'ask', grants: Grants.open({ root: '/w', env }) });
  assert.equal(later.decide(mcpTool), DECISION.allow);
  assert.equal(later.decide(otherTool), DECISION.ask);
  assert.deepEqual(later.questions(otherTool), [{ scope: 'server', name: 'other' }], 'the "no" to all MCP was kept');
});

test('no, no, always records the tool alone', async (t) => {
  const env = home(t);
  const policy = new Policy({ mode: 'ask', grants: Grants.open({ root: '/w', env }) });
  const { result, text } = await answer(policy, mcpTool, ['n', 'n', 'a']);
  assert.equal(result.decision, DECISION.allow);
  assert.match(text, /allow this call\?[^\n]*always/);

  const g = Grants.open({ root: '/w', env });
  assert.deepEqual([g.mcp, g.server('valis'), g.tool(mcpTool.name)], [false, false, true]);
});

test('a one-off yes or no to the call itself is not recorded', async (t) => {
  for (const key of ['y', 'n']) {
    const env = home(t);
    const policy = new Policy({ mode: 'ask', grants: Grants.open({ root: '/w', env }) });
    await answer(policy, mcpTool, ['n', 'n', key]);
    const again = new Policy({ mode: 'ask', grants: Grants.open({ root: '/w', env }) });
    assert.equal(again.decide(mcpTool), DECISION.ask, `key ${key}`);
    assert.equal(again.questions(mcpTool).length, 0, `key ${key}: the broad noes were kept`);
  }
});

test('Enter does not answer a broad question', async () => {
  // One habitual Enter must not grant every MCP tool from now on.
  const policy = new Policy({ mode: 'ask' });
  const { result } = await answer(policy, mcpTool, [CR, 'a', 'n', CR, 'n', 'y']);
  assert.equal(result.decision, DECISION.allow);
  assert.deepEqual(result.answers.map((a) => a.allow), [false, false]);
});

test('Escape on a broad question refuses the call without recording a no', async () => {
  const grants = Grants.memory();
  const policy = new Policy({ mode: 'ask', grants });
  const { result } = await answer(policy, mcpTool, [ESC]);
  assert.equal(result.decision, DECISION.deny);
  assert.equal(grants.mcp, null);
});
