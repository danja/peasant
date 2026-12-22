// Every setting must reach the code it claims to control.
//
// Four did not: PEASANT_MAX_TOOL_RESULT, PEASANT_KEEP_RECENT, PEASANT_KEEP_SESSIONS and
// PEASANT_BACKOFF_MS were documented, parsed and validated, and the code that
// needed them read DEFAULTS. example-env.test.js bound each setting to its
// documentation, and nothing bound it to a use.
//
// This proves only that something reads the resolved value. That the value then
// changes behaviour is tests/unit/settings-reach.test.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { listFiles } from './lib/scan.js';
import { DEFAULTS } from '../../src/config/preferences.js';

const sources = listFiles(['src'])
  .filter((f) => f.endsWith('.js') && !f.endsWith(path.join('config', 'preferences.js')))
  .map((f) => fs.readFileSync(f, 'utf8'));

const reads = (key, text) => new RegExp(`(?:prefs\\??|preferences\\(env\\))\\.${key}\\b`).test(text);

test('every preference is read from the resolved preferences somewhere in src/', () => {
  const unused = Object.keys(DEFAULTS).filter((key) => !sources.some((text) => reads(key, text)));
  assert.deepEqual(unused, [], `parsed and then ignored: ${unused.join(', ')}`);
});

test('reading the default does not count as reading the setting', () => {
  assert.equal(reads('backoffMs', 'x = DEFAULTS.backoffMs'), false);
  assert.equal(reads('backoffMs', 'x = prefs.backoffMs'), true);
  assert.ok(sources.length > 20, 'no source found -- this guard is blind');
});
