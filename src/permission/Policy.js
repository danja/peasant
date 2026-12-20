// What the agent may do without being asked.
//
// The policy reads a tool's declared `mutates` flag, and for an MCP tool the
// server it came from, and nothing else. It does not try to judge what a
// particular command *means* -- parsing a shell line to decide whether it is
// dangerous is a losing game, and a check that can be fooled is worse than one
// that is honestly absent, because it invites trust it has not earned.

import { Grants } from './Grants.js';

export const MODES = ['ask', 'allow', 'deny'];

export const DECISION = Object.freeze({
  allow: 'allow',
  ask: 'ask',
  deny: 'deny',
});

// The broad questions put before an MCP call, broadest first. Each answer to
// one is recorded, so a question answered once is not put again.
export const SCOPES = Object.freeze(['mcp', 'server']);

export class Policy {
  #mode;
  #alwaysAllow = new Set();
  #denied = new Set();
  #grants;

  constructor({ mode = 'ask', allow = [], deny = [], grants = Grants.memory() } = {}) {
    if (!MODES.includes(mode)) {
      throw new Error(`permission mode must be one of ${MODES.join(', ')}; got ${JSON.stringify(mode)}`);
    }
    this.#mode = mode;
    for (const name of allow) this.#alwaysAllow.add(name);
    for (const name of deny) this.#denied.add(name);
    this.#grants = grants;
  }

  get mode() { return this.#mode; }
  get allowed() { return [...this.#alwaysAllow]; }
  get grants() { return this.#grants; }

  decide(tool) {
    if (this.#denied.has(tool.name)) return DECISION.deny;

    // Reading inside the workspace is not an action worth interrupting someone
    // for. The confinement in src/tools/paths.js is what makes that true, and
    // it is checked by tests rather than assumed here.
    if (!tool.mutates) return DECISION.allow;

    if (this.#alwaysAllow.has(tool.name)) return DECISION.allow;
    if (tool.server && this.#granted(tool)) return DECISION.allow;
    if (this.#mode === 'allow') return DECISION.allow;
    if (this.#mode === 'deny') return DECISION.deny;
    return DECISION.ask;
  }

  #granted(tool) {
    const g = this.#grants;
    return g.mcp === true || g.server(tool.server) === true || g.tool(tool.name);
  }

  // Which broad questions are still open for this tool, broadest first. A
  // built-in tool has none; an MCP tool has those not yet answered.
  questions(tool) {
    if (!tool.server) return [];
    const open = [];
    if (this.#grants.mcp === null) open.push({ scope: 'mcp' });
    if (this.#grants.server(tool.server) === null) open.push({ scope: 'server', name: tool.server });
    return open;
  }

  // Records what the prompt was told. For an MCP tool every answer to a broad
  // question is kept, and "always" for the tool itself; for a built-in tool
  // "always" lasts the session only, as it always has.
  record(tool, { answers = [], remember = false } = {}) {
    for (const a of answers) this.#grants.record(a.scope, a.name ?? null, a.allow);
    if (!remember) return;
    if (tool.server) this.#grants.record('tool', tool.name, true);
    else this.rememberAllow(tool.name);
  }

  // "Yes, and don't ask again for this tool" -- for the rest of the session
  // only. Nothing here is written to disk: a durable grant for a built-in tool
  // is a decision that should be made deliberately in configuration, not by
  // pressing a key once while impatient. MCP answers are the exception, and
  // are recorded through `record` above.
  rememberAllow(toolName) { this.#alwaysAllow.add(toolName); }

  rememberDeny(toolName) { this.#denied.add(toolName); }
}
