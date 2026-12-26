import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpClient } from '../../src/mcp/Client.js';
import { activeTools } from '../../src/mcp/catalog.js';
import { adaptTool } from '../../src/mcp/adapt.js';
import { specs } from '../../src/tools/registry.js';

test('large catalogs load real tools on demand and bound the active window', async () => {
  const client = { name: 'reaper' };
  const inventory = ['batch_automation', ...Array.from({ length: 30 }, (_, i) => 'edit_' + i)]
    .map(name => adaptTool(client, { name }, { localOnly: true }));
  assert.deepEqual(activeTools([], inventory.slice(0, 3)), inventory.slice(0, 3));
  const active = activeTools([], inventory, new Set([inventory[0].name]));
  const [load, batch] = active;
  assert.equal(batch, inventory[0]);
  assert.ok(JSON.stringify(specs(active)).length < JSON.stringify(specs(inventory)).length);
  await load.invoke({ names: inventory.slice(1, 13).map(t => t.name) });
  await load.invoke({ names: [inventory[13].name] });
  assert.equal(active.length, 14);
  assert.equal(active.at(-1), inventory[13]);
  assert.ok(active.at(-1).localOnly && active.at(-1).mutates);
  assert.ok(!active.includes(inventory[1]));
  await assert.rejects(load.invoke({ names: ['unlisted'] }), /listed/);
});

async function fixture(t) {
  const state = { starts: 0, calls: 0, readOnly: true };
  const client = McpClient.fromConfig('test', { url: 'https://test.invalid' }, {
    async fetch(url, { body }) {
      const { method, id } = JSON.parse(body);
      let result = {};
      if (method === 'initialize') state.starts++;
      if (method === 'tools/list') {
        if (state.stale) { state.stale = false; return new Response('', { status: 404 }); }
        result.tools = [{ name: 'tool', annotations: { readOnlyHint: state.readOnly } }];
      }
      if (method === 'tools/call') {
        state.calls++;
        result = { structuredContent: { success: false, error: 'Broken pipe' } };
      }
      return Response.json({ jsonrpc: '2.0', id, result });
    },
  });
  t.after(() => client.close());
  await client.connect();
  return { client, state };
}

test('backend pipe failure reconnects without replaying the call', async t => {
  const { client, state } = await fixture(t);
  await assert.rejects(client.callTool('tool', {}), /Reconnected.*not replayed/);
  assert.equal(state.starts, 2);
  assert.equal(state.calls, 1);
});

test('revalidation restores expired sessions and blocks changed permissions', async t => {
  const { client, state } = await fixture(t);
  state.stale = true;
  await client.revalidate();
  assert.equal(state.starts, 2);
  state.readOnly = false;
  await assert.rejects(client.revalidate(), /declarations changed/);
  await assert.rejects(client.callTool('tool', {}), /declarations changed/);
  assert.equal(state.calls, 0);
});
