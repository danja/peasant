// What MCP servers are configured, what they offer, and whether they work.

import { loadServers, configFiles } from '../mcp/config.js';
import { connectServers, closeServers } from '../mcp/connect.js';
import { offeredBy } from '../mcp/adapt.js';
import { workspaceRoot } from '../tools/paths.js';
import { Grants } from '../permission/Grants.js';
import { Policy, DECISION } from '../permission/Policy.js';
import { Prompt } from '../permission/Prompt.js';
import { preferences } from '../config/preferences.js';

export async function mcp(term, env, { signal, selected } = {}) {
  const cwd = workspaceRoot();
  const { servers, problems } = loadServers({ env, cwd, selected });

  term.line(term.paint('configuration', 'bold'));
  for (const file of configFiles({ env, cwd })) {
    const named = [...servers.values()].filter((s) => s.source === file).length;
    term.line(term.paint(`  ${named > 0 ? `${named} server(s)` : 'none      '}  ${file}`, 'grey'));
  }
  for (const p of problems) term.line(term.paint(`  ${p}`, 'yellow'));
  term.line('');

  if (selected?.size === 0) { term.line('MCP disabled for this invocation.'); return 0; }
  if (selected && servers.size === 0) return 1;
  if (servers.size === 0) {
    term.line(term.paint('no MCP servers configured.', 'grey'));
    term.line(term.paint('Write one of the files above, in the shape every MCP client uses:', 'grey'));
    term.line('');
    term.line(term.paint('  {"mcpServers": {', 'grey'));
    term.line(term.paint('    "files":  {"command": "npx", "args": ["-y", "some-mcp-server"]},', 'grey'));
    term.line(term.paint('    "remote": {"url": "https://example.com/mcp", "headers": {}}', 'grey'));
    term.line(term.paint('  }}', 'grey'));
    return 0;
  }

  term.line(term.paint('servers', 'bold'));
  const grants = Grants.open({ root: cwd, env });
  const prompt = new Prompt({ terminal: term });
  const { clients, failed, tools, alwaysAllow } = await connectServers({
    env, cwd, signal, grants, selected, timeoutMs: preferences(env).mcpConnectTimeoutMs,
    approve: (request, options) => prompt.approveServer(request, options),
    onProgress: (m) => term.status(term.paint(`  ${m}...`, 'grey')),
  });
  term.clearStatus();

  // The same policy a session would build, so "asks first" here is what a
  // session will actually do, recorded answers included.
  const policy = new Policy({ mode: 'ask', allow: alwaysAllow, grants });

  try {
    for (const client of clients) {
      const info = client.serverInfo;
      // padEnd only pads; a name longer than the column runs into what
      // follows, which is how "codebase-memory" and its version became one word.
      const { offered } = offeredBy(client, servers.get(client.name));
      const count = offered.length === client.tools.length
        ? `${client.tools.length} tools`
        : `${offered.length} of ${client.tools.length} tools offered`;
      term.line(`${term.paint(client.name.padEnd(14), 'bold')} `
        + term.paint(`${info?.name ?? 'unknown'} ${info?.version ?? ''} · ${count}`, 'grey'));
      for (const tool of offered) {
        const adapted = tools.find((x) => x.description.includes(`[${client.name}]`)
          && x.name.endsWith(tool.name.toLowerCase().replace(/[^a-z0-9_]+/g, '_')));
        const configured = adapted && alwaysAllow.includes(adapted.name);
        const asks = adapted && policy.decide(adapted) === DECISION.ask;
        const writes = !adapted || !adapted.mutates ? ''
          : configured ? term.paint(' (alwaysAllow)', 'cyan')
            : asks ? term.paint(' (asks first)', 'yellow')
              : term.paint(' (allowed, recorded)', 'cyan');
        term.line(term.paint(`  ${tool.name}`, 'cyan') + writes);
        if (tool.description) term.line(term.paint(`    ${firstLine(tool.description)}`, 'grey'));
      }
    }
    for (const f of failed) {
      term.line(`${term.paint(f.name.padEnd(14), 'yellow')} ${f.error}`);
    }
  } finally {
    await closeServers(clients);
  }

  term.line('');
  term.line(term.paint('recorded answers', 'bold'));
  term.line(term.paint(`  ${grants.file}`, 'grey'));
  const said = (v) => (v === null ? 'not asked yet' : (v ? 'yes' : 'no'));
  term.line(term.paint(`  every MCP tool: ${said(grants.mcp)}`, 'grey'));
  for (const client of clients) {
    term.line(term.paint(`  every tool from ${client.name}: ${said(grants.server(client.name))}`, 'grey'));
  }

  term.line('');
  term.line(term.paint(
    `${tools.length} tool${tools.length === 1 ? '' : 's'} would be offered to the model, `
    + 'alongside the seven built in', 'grey'));
  return selected && failed.length ? 1 : 0;
}

function firstLine(text) {
  const line = String(text).split('\n')[0].trim();
  return line.length > 90 ? `${line.slice(0, 90)}...` : line;
}
