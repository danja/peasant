import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { McpClient } from '../../src/mcp/Client.js';
import { FakeProvider, textChunks } from './lib/FakeProvider.js';

const bin = fileURLToPath(new URL('../../bin/peasant.js', import.meta.url));

test('an MCP client can delegate a workspace task to the Peasant executable', async (t) => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'peasant-mcp-server-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await writeFile(path.join(workspace, 'note.txt'), 'fixture from the selected workspace\n');
  const provider = await new FakeProvider().start();
  t.after(() => provider.stop());
  provider.respond({ chunks: [{
    choices: [{
      index: 0,
      delta: { tool_calls: [{
        index: 0, id: 'read-note', type: 'function',
        function: { name: 'read', arguments: '{"path":"note.txt"}' },
      }] },
      finish_reason: 'tool_calls',
    }],
  }] }).respond({ chunks: textChunks('The note is a fixture.') });

  const home = path.join(workspace, 'peasant-home');
  const client = McpClient.fromConfig('peasant', {
    command: process.execPath,
    args: [bin, 'mcp-server', workspace],
    env: { HOME: workspace, PEASANT_HOME: home, PEASANT_PROVIDERS: 'ollama', OLLAMA_BASE_URL: provider.baseUrl },
  });
  try {
    await client.connect({ timeoutMs: 3000 });
    assert.deepEqual(client.tools.map((tool) => tool.name), ['delegate']);
    await assert.rejects(client.callTool('delegate', { task: '   ' }, { timeoutMs: 3000 }),
      { code: -32602 });
    assert.equal(provider.requests.length, 0);

    const result = await client.callTool('delegate', { task: 'Read note.txt and summarize it.' }, { timeoutMs: 5000 });
    assert.equal(result.isError, false);
    assert.equal(result.structured.answer, 'The note is a fixture.');
    assert.equal(result.structured.status, 'done');
    assert.match(result.text, /Peasant session:/);
    assert.deepEqual(await readdir(path.join(home, 'sessions')), [`${result.structured.session}.jsonl`]);
    assert.deepEqual(provider.lastRequest.body.tools.map((tool) => tool.function.name), ['read', 'ls', 'glob', 'grep']);
    assert.match(provider.lastRequest.body.messages.at(-1).content, /fixture from the selected workspace/);
  } finally {
    await client.close();
  }
});
