// The measuring script. A task whose check passes on untouched files, or fails
// on a correct answer, would make every figure it produces wrong.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { options } from '../../bin/measure-task.js';
import { median, report, spread } from '../../bin/measure/report.js';
import { check, runOnce, settings } from '../../bin/measure/run.js';
import { TASKS, taskNamed } from '../../bin/measure/tasks/index.js';
import { CASES, reference } from '../../bin/measure/tasks/tariff.js';
import { Terminal } from '../../src/ui/Terminal.js';
import { FakeProvider, textChunks } from './lib/FakeProvider.js';

// Node gained the flag partway through version 22, and the check is not run
// without it.
const skip = process.allowedNodeEnvironmentFlags.has('--permission') ? false : 'this Node has no --permission';
const quiet = () => new Terminal({ out: { write() {} }, err: { write() {} }, colour: false, env: {} });

function workspace(t, files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'peasant-check-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  return root;
}

const ANSWERS = {
  tariff: { 'src/quote.js': `export const quote = ${reference.toString().replace('function reference', 'function')};` },
  bugfix: { 'src/offers.js': taskNamed('bugfix').files['src/offers.js']
    .replace('for (const product of products) {', 'const copies = products.map((p) => ({ ...p }));\n  for (const product of copies) {')
    .replace('return products;', 'return copies;') },
};

for (const task of TASKS) {
  test(`${task.name}: untouched files fail and a right answer passes`, { skip }, async (t) => {
    assert.ok((await check(task.name, workspace(t, task.files))).some((c) => !c.ok));
    const done = await check(task.name, workspace(t, { ...task.files, ...ANSWERS[task.name] }));
    assert.deepEqual(done.filter((c) => !c.ok), []);
  });
}

test('tariff: each rule has a case that goes wrong without it', () => {
  const plain = reference({ ...CASES.find((c) => c.name === 'floor').parcel });
  assert.equal(plain, 600, 'the smallest sum, taxed');
  for (const { name, parcel } of CASES) {
    if (name === 'floor') continue;
    assert.notEqual(reference(parcel), plain, `${name} makes no difference to the price`);
  }
});

test('tariff: the documents are too long to keep in a small window, and none is cut when read', () => {
  const docs = Object.entries(taskNamed('tariff').files).filter(([name]) => name.startsWith('docs/')).map(([, text]) => text);
  assert.equal(docs.length, 10);
  assert.ok(docs.every((d) => d.length > 4000 && d.length < 7800), docs.map((d) => d.length).join(' '));
});

test('code being checked can neither write files nor start programs', { skip }, async (t) => {
  const task = taskNamed('tariff');
  const root = workspace(t, { ...task.files, 'src/quote.js': `
    import fs from 'node:fs';
    import { execFileSync } from 'node:child_process';
    const tried = [() => fs.writeFileSync('escaped', ''), () => execFileSync('touch', ['escaped'])];
    for (const attempt of tried) { try { attempt(); } catch {} }
    export const quote = () => 0;` });
  await check('tariff', root);
  assert.equal(fs.existsSync(path.join(root, 'escaped')), false);
});

test('a run uses only the provider named, and offers the model no shell', { skip }, async (t) => {
  const fake = await new FakeProvider().start();
  const home = workspace(t, {});
  t.after(() => fake.stop());
  const usage = { prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 400 } };
  const fixed = ANSWERS.bugfix['src/offers.js'];
  fake.respond({ chunks: [
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'w', function: {
      name: 'write', arguments: JSON.stringify({ path: 'src/offers.js', content: fixed }),
    } }] }, finish_reason: 'tool_calls' }] },
    { choices: [], usage },
  ] });
  fake.respond({ chunks: textChunks('done', { usage: { ...usage, prompt_tokens: 1200 } }) });

  const env = settings({ PEASANT_HOME: home, OLLAMA_BASE_URL: fake.baseUrl, OLLAMA_MODEL: 'm' }, { provider: 'ollama', window: 9000 });
  assert.equal(env.PEASANT_PROVIDERS, 'ollama');
  assert.equal(env.OLLAMA_CONTEXT_LENGTH, '9000');
  const before = process.cwd();
  const run = await runOnce(taskNamed('bugfix'), env, { term: quiet(), signal: new AbortController().signal, timeoutMs: 20_000 });

  assert.equal(process.cwd(), before);
  assert.deepEqual(
    [run.passed, run.ended, run.turns, run.input, run.cached, run.output, run.largest],
    [true, 'finished', 2, 2200, 800, 100, 1200],
  );
  assert.ok(!fake.lastRequest.body.tools.some((tool) => tool.function.name === 'bash'));
});

test('a window cannot be pretended for a provider with no setting for it', () => {
  assert.throws(() => settings({}, { provider: 'groq', window: 9000 }), /no setting for its window/);
});

test('options are checked before anything is spent', () => {
  assert.throws(() => options([]), /--provider is required/);
  assert.throws(() => options(['--provider', 'x', '--task', 'nope']), /no task called "nope"/);
  assert.throws(() => options(['--provider', 'x', '--runs', '0']), /--runs must be/);
  assert.throws(() => options(['--provider', 'x', '--vary', 'HOME=a,b']), /--vary takes one of/);
  assert.throws(() => options(['--provider', 'x', '--vary', 'PEASANT_COMPACT_TO=0.3']), /at least two/);
  assert.deepEqual(options(['--provider', 'x', '--vary', 'PEASANT_COMPACT_TO=0.3,0.5']).variants.map((v) => v.vary),
    [{ PEASANT_COMPACT_TO: '0.3' }, { PEASANT_COMPACT_TO: '0.5' }]);
});

test('a report gives the median with its range', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(spread([5, 5]), '5');
  assert.equal(spread([1000, 3000, 2000]), '2,000 (1,000 to 3,000)');
  const run = { right: 3, total: 5, passed: false, missed: ['tax'], ended: 'finished', turns: 2, input: 10, cached: 0, output: 1, reasoning: 0, largest: 10, compactions: 0, summaries: 0, rereads: 0, seconds: 1.4 };
  assert.match(report([{ label: 'a', runs: [run] }, { label: 'b', runs: [] }]), /\| a \| 0 of 1 \| 3 of 5 \|/);
});
