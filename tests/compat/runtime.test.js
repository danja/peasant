import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('the current Node binary passes the runtime probe', () => {
  const probe = fileURLToPath(new URL('../../bin/probe-runtime.js', import.meta.url));
  const output = execFileSync(process.execPath, [probe, '--json'], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  const { node, results } = JSON.parse(output);
  assert.equal(node, process.version);
  assert.ok(Object.keys(results).length > 0, 'the probe must report at least one check');
  for (const [name, result] of Object.entries(results)) assert.equal(result.ok, true, name);
});
