import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from '../../src/config/Env.js';
import { connect } from '../../src/provider/connect.js';
import { checkToolCall } from '../../src/provider/tool-check.js';

const provider = process.env.PEASANT_LIVE_PROVIDER;

test('the selected provider makes a valid tool call', {
  skip: provider ? false : 'Set PEASANT_LIVE_PROVIDER to opt in to a metered request.',
}, async () => {
  assert.match(provider, /^[a-z][a-z0-9-]*$/, 'select exactly one provider');
  const env = load({ env: { ...process.env, PEASANT_PROVIDERS: provider } });
  const { clients: [client], prefs } = await connect(env, { signal: AbortSignal.timeout(30_000) });
  const result = await checkToolCall(client, { timeoutMs: prefs.toolCheckTimeoutMs });
  assert.equal(result.outcome, 'ok', `${result.provider}/${result.model}: ${result.detail}`);
});
