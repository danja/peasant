// The one list of tasks. A task is a prompt, the files it starts from, and a
// check that decides whether it was done, so that "finished" is never a matter
// of opinion.

import bugfix from './bugfix.js';
import tariff from './tariff.js';

export const TASKS = Object.freeze([tariff, bugfix]);

export function taskNamed(name) {
  const task = TASKS.find((t) => t.name === name);
  if (!task) throw new Error(`no task called ${JSON.stringify(name)}; there are: ${TASKS.map((t) => t.name).join(', ')}`);
  return task;
}
