// Connecting every configured MCP server, and surviving the ones that fail.
//
// A server that will not start must not stop peasant starting: they are other
// people's processes and other people's hosts, and one being broken is a normal
// Tuesday.
//
// A server the *project* defines is a different matter: starting it runs a
// command somebody put in a repository. Those need the user's approval first.

import { DEFAULTS } from '../config/preferences.js';
import { McpClient } from './Client.js';
import { loadServers } from './config.js';
import { adaptAll } from './adapt.js';

// `grants` holds earlier approvals and `approve` asks for a new one, answering
// true, false, or null when nobody could be asked. Without them a project's
// servers are not started: a caller that forgets fails safe.
export async function connectServers({
  env = process.env, cwd = process.cwd(), signal, onProgress = () => {},
  timeoutMs = DEFAULTS.mcpConnectTimeoutMs, grants = null, approve = null, selected = null, definitions, taken,
} = {}) {
  const { servers, problems, unapproved } = definitions ?? loadServers({ env, cwd, selected });
  const failed = [...problems.map((p) => ({ name: '(config)', error: p }))];

  // One question at a time, and all of them before anything is started.
  for (const [name, request] of unapproved) {
    const refusal = await refusalFor(name, request, { grants, approve, signal });
    if (refusal === null) continue;
    servers.delete(name);
    failed.push({ name, error: refusal });
  }

  if (servers.size > 0) onProgress(`connecting to ${[...servers.keys()].join(', ')}`);

  // Together rather than in turn, so several unreachable servers cost one
  // timeout and not one each. Results keep the configured order, which is what
  // keeps tool names stable between runs.
  const results = await Promise.all([...servers].map(async ([name, config]) => {
    let client = null;
    try {
      client = McpClient.fromConfig(name, config, { cwd });
      await client.connect({ signal, timeoutMs });
      return { name, client };
    } catch (error) {
      // A server that started and then never answered is still running.
      await client?.close().catch(() => {});
      return { name, error };
    }
  }));

  const clients = results.filter((r) => !r.error).map((r) => r.client);
  if (signal?.aborted) {
    await closeServers(clients);
    signal.throwIfAborted();
  }
  for (const r of results) if (r.error) failed.push({ name: r.name, error: r.error.message });

  const { tools, alwaysAllow, unknown, pinned } = adaptAll(clients, { config: servers, taken });
  return { clients, failed: [...failed, ...unknown], tools, alwaysAllow, pinned };
}

// Why a project's server may not be started, or null when it may.
async function refusalFor(name, request, { grants, approve, signal }) {
  let allowed = grants?.approval(name, request.fingerprint) ?? null;
  if (allowed === null && approve) {
    allowed = await approve({ name, ...request }, { signal });
    if (allowed !== null) grants?.recordApproval(name, request.fingerprint, allowed);
  }
  if (allowed === true) return null;
  return allowed === false
    ? `not started: you refused it. Delete its entry under "approvals" in ${grants?.file ?? 'permissions.json'} to be asked again`
    : `not started: ${request.file} defines it and it has not been approved. Run "peasant mcp" here in a terminal to review it`;
}

export async function closeServers(clients) {
  await Promise.all(clients.map((c) => c.close().catch(() => {})));
}
