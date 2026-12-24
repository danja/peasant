#!/usr/bin/env node
// One fixed task, run repeatably, numbers out.
//
// CLAUDE.md asks for budget and compaction changes to be measured, not
// asserted. Doing that by hand gave one run of each, which cannot tell a
// difference from chance.
//
// It uses the named provider's quota, so it is never part of `npm test`.

import { parseArgs } from 'node:util';
import { load } from '../src/config/Env.js';
import { TUNABLE_ENV_VARS } from '../src/config/preferences.js';
import { Terminal } from '../src/ui/Terminal.js';
import { report, runLine } from './measure/report.js';
import { runOnce, settings } from './measure/run.js';
import { TASKS, taskNamed } from './measure/tasks/index.js';

const USAGE = `usage: node bin/measure-task.js --provider NAME [options]

  --provider NAME       whose quota to spend; required
  --task NAME           ${TASKS.map((t) => `${t.name}: ${t.about}`).join('\n                        ')}
  --runs N              runs of each setting (default 3)
  --window N            pretend the model holds only N tokens, to force compaction
  --vary NAME=A,B       compare values of one PEASANT_* setting, taking turns
  --timeout SECONDS     give up on one run after this long (default 900)
  --trace               show each tool call and compaction as it happens
  --keep                leave each workspace behind and say where

The model may read and change files in a temporary copy. It gets no shell.`;

export function options(argv) {
  const { values } = parseArgs({ args: argv, options: {
    provider: { type: 'string' }, task: { type: 'string', default: TASKS[0].name },
    runs: { type: 'string', default: '3' }, window: { type: 'string' }, vary: { type: 'string' },
    timeout: { type: 'string', default: '900' }, keep: { type: 'boolean', default: false },
    trace: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  } });
  if (values.help) return { help: true };
  if (!values.provider) throw new Error('--provider is required: a run spends that provider\'s quota');

  const count = (name) => {
    const n = Number(values[name]);
    if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a whole number above zero; got ${JSON.stringify(values[name])}`);
    return n;
  };
  return {
    provider: values.provider,
    task: taskNamed(values.task),
    runs: count('runs'),
    window: values.window === undefined ? null : count('window'),
    timeoutMs: count('timeout') * 1000,
    keep: values.keep,
    trace: values.trace,
    variants: variants(values.vary),
  };
}

function variants(text) {
  if (text === undefined) return [{ label: 'as configured', vary: {} }];
  const [name, list = ''] = text.split('=');
  if (!TUNABLE_ENV_VARS.includes(name)) throw new Error(`--vary takes one of ${TUNABLE_ENV_VARS.join(', ')}; got ${name}`);
  const values = list.split(',').map((v) => v.trim()).filter(Boolean);
  if (values.length < 2) throw new Error(`--vary needs at least two values to compare, as in ${name}=A,B`);
  return values.map((value) => ({ label: `${name}=${value}`, vary: { [name]: value } }));
}

async function main() {
  const term = new Terminal();
  let chosen;
  try {
    chosen = options(process.argv.slice(2));
  } catch (e) {
    term.error(`${e.message}\n\n${USAGE}`);
    return 64;
  }
  if (chosen.help) { term.line(USAGE); return 0; }

  const { task, runs, provider, window, timeoutMs, keep } = chosen;
  const trace = chosen.trace ? (line) => { if (line !== null) term.error(line); } : null;
  const env = load();
  const groups = chosen.variants.map((v) => ({ ...v, env: settings(env, { provider, window, vary: v.vary }), runs: [] }));

  // Ctrl-C stops the measuring and still reports what was measured.
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());

  let failure = null;
  try {
    for (let i = 0; i < runs; i++) {
      // Taking turns, and starting with a different one each time: a server that
      // slows down as it warms up would otherwise look like a setting's fault.
      for (let j = 0; j < groups.length; j++) {
        const group = groups[(i + j) % groups.length];
        const result = await runOnce(task, group.env, { term, signal: controller.signal, timeoutMs, keep, trace });
        group.runs.push(result);
        term.error(`${group.label}, run ${i + 1} of ${runs}: ${runLine(result)}${result.root ? `\n  ${result.root}` : ''}`);
      }
    }
  } catch (e) {
    if (!controller.signal.aborted) failure = e;
  }

  if (groups.some((g) => g.runs.length > 0)) {
    term.line(`Task \`${task.name}\` on ${provider}${window ? `, window ${window}` : ''}, ${runs} runs of each.\n`);
    term.line(report(groups));
  }
  if (failure) { term.error(failure.message); return 1; }
  return controller.signal.aborted ? 130 : 0;
}

if (import.meta.main ?? process.argv[1]?.endsWith('measure-task.js')) process.exit(await main());
