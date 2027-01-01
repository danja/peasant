// Assembling everything a command needs: providers, policy, tools, workspace.
//
// One place, so `ask`, `run` and the session cannot drift apart on how a
// provider is chosen or when permission is required.

import { connect } from '../provider/connect.js';
import { Policy } from '../permission/Policy.js';
import { Prompt } from '../permission/Prompt.js';
import { Grants } from '../permission/Grants.js';
import { workspaceRoot } from '../tools/paths.js';
import { TokenEstimator } from '../agent/TokenEstimator.js';
import { ContextBudget } from '../agent/ContextBudget.js';
import { Compactor } from '../agent/Compactor.js';
import { TOOLS } from '../tools/registry.js';
import { taskTools } from '../mcp/task-tools.js';
import { loadContext, renderContext } from '../agent/context-files.js';

export async function build(term, env, { allowAll = false, readOnly = false, signal, quiet = false, mcp = true, selected, choose } = {}) {
  const root = workspaceRoot();

  const { router, clients, failed, skipped, prefs } = await connect(env, {
    signal,
    onProgress: (m) => { if (!quiet) term.status(term.paint(`  ${m}...`, 'grey')); },
  });
  term.clearStatus();

  for (const f of failed) {
    term.error(term.paint(`  ${f.name} unavailable: ${f.error}`, 'yellow'));
  }

  const prompt = new Prompt({ terminal: term, choose });

  const estimator = new TokenEstimator();
  const budget = new ContextBudget({ estimator, compactAt: prefs.compactAt, compactTo: prefs.compactTo, replyReserve: prefs.replyReserve });

  // Answers to the MCP permission questions, from earlier sessions in this
  // workspace, and which of the project's own servers may be started.
  const grants = Grants.open({ root, env });

  const policy = new Policy({
    mode: readOnly ? 'deny' : allowAll ? 'allow' : (env.PEASANT_PERMISSION_MODE ?? 'ask'),
    grants,
  });

  const toolbox = mcp && !readOnly ? await taskTools({
    env, cwd: root, signal, grants, policy, builtins: TOOLS, selected,
    timeoutMs: prefs.mcpConnectTimeoutMs,
    approve: (request, options) => prompt.approveServer(request, options),
    onProgress: (m) => { if (!quiet) term.status(term.paint(`  ${m}...`, 'grey')); },
    onReady: () => term.clearStatus(),
    onFailure: f => term.error(term.paint(`  mcp ${f.name}: ${f.error}`, 'yellow')),
  }) : {
    tools: readOnly ? TOOLS.filter(tool => !tool.mutates) : TOOLS,
    mcpClients: [], mcpTools: [], mcpAlwaysAllow: [],
  };

  const compactor = new Compactor({
    router, estimator, keepRecent: prefs.keepRecent,
    afterCompact: async (signal) => {
      await Promise.all(toolbox.mcpClients.map(async client => {
        if (toolbox.isActive && !toolbox.isActive(client.name)) return;
        try {
          await client.revalidate({ signal });
        } catch (error) {
          if (!signal?.aborted) term.error(term.paint(`  mcp ${client.name}: ${error.message}`, 'yellow'));
        }
      }));
    },
  });

  // Standing instructions from configuration, folded into the system prompt.
  // Everything here is resent on every turn, so its size is reported rather
  // than absorbed silently.
  const contextFiles = loadContext({ root, env });
  for (const note of contextFiles.notes) term.error(term.paint(`  ${note}`, 'yellow'));

  return {
    root, router, clients, failed, skipped, prefs, policy, prompt,
    estimator, budget, compactor,
    ...toolbox,
    contextFiles,
    context: renderContext(contextFiles.found),
  };
}

// A mutating tool with mode `ask` and no terminal cannot be resolved: hanging
// is the worst answer and silently allowing is the second worst.
export function assertCanAsk(term, policy, prompt) {
  if (policy.mode !== 'ask' || prompt.interactive) return true;
  term.error(term.paint(
    'no terminal attached, so peasant cannot ask before changing anything.\n'
    + 'Re-run with --allow-all if that is what you intend.', 'red'));
  return false;
}
