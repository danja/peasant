// Runs one task's check, in a process of its own.
//
// The check imports code a model has just written. The caller starts this under
// Node's permission model, able to read the workspace and this directory and to
// do nothing else: not write, not start a process.
//
// usage: node --permission ... run-check.js <task> <workspace>

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { taskNamed } from './tasks/index.js';

const [, , name, root] = process.argv;
let results;
try {
  results = await taskNamed(name).check((file) => import(pathToFileURL(path.join(root, file)).href));
} catch (e) {
  results = [{ name: `could not load: ${e.message.split('\n')[0]}`, ok: false }];
}
process.stdout.write(`\n${JSON.stringify(results)}\n`);
process.exit(0);
