// Where MCP servers are declared.
//
// The same layering as .env, and for the same reason: a server you always want
// belongs with peasant, and a server specific to one repository belongs with
// that repository.
//
//   ~/.config/peasant/mcp.json   (or $PEASANT_HOME/mcp.json)
//   ./.peasant/mcp.json
//
// The shape is the one every other MCP client uses, so a block can be copied
// from an existing configuration without translation:
//
//   { "mcpServers": {
//       "files":  { "command": "npx", "args": ["-y", "@x/server"], "env": {} },
//       "remote": { "url": "https://example.com/mcp", "headers": {} }
//   } }
//
// A later block that names neither command nor url REFINES the server of that
// name instead of replacing it: its fields are laid over the earlier block's.
// So a repository can narrow a global server to the tools it needs
// ({ "valis": { "tools": [...] } }) without repeating its command, its URL or
// a token in its headers. With nothing earlier to refine, it is kept as it is
// and fails at connection, by name, for want of a command or url.

//
// The two files are not equally trusted. The user's is the user's; the
// project's arrives with a clone. So a server the project defines, or changes
// in any way beyond choosing its tools, is returned in `unapproved` for the
// caller to ask about, and ${NAME} is expanded in the user's file only: in a
// project's, "headers": { "x": "${GROQ_API_KEY}" } would post a key anywhere.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fromProject } from '../config/Env.js';

// What a project may change about a user's server without approval. Choosing
// tools starts nothing and grants nothing: the permission policy still applies.
const HARMLESS = Object.freeze(['tools', 'disabled', '_comment']);

export function configFiles({ env = process.env, cwd = process.cwd(), home = os.homedir() } = {}) {
  const userDir = env.PEASANT_HOME
    ? (env.PEASANT_HOME.startsWith('~') ? path.join(home, env.PEASANT_HOME.slice(1)) : env.PEASANT_HOME)
    : path.join(env.XDG_CONFIG_HOME ?? path.join(home, '.config'), 'peasant');

  return [path.join(userDir, 'mcp.json'), path.join(cwd, '.peasant', 'mcp.json')];
}

// Later files override earlier ones by server name, so a repository can replace
// a globally configured server without disabling it everywhere.
export function loadServers(options = {}) {
  const servers = new Map();
  const problems = [];
  const unapproved = new Map();
  const written = new Map(); // each server before expansion, for approval

  const files = options.files ?? configFiles(options);
  const last = files.at(-1);
  const project = options.projectFile
    ?? (options.files || files.indexOf(last) !== files.length - 1 ? null : last);

  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      // Named, not skipped: a malformed config is a typo to fix, and silently
      // ignoring it means a server that simply never appears.
      problems.push(`${file}: not valid JSON (${e.message})`);
      continue;
    }

    const block = parsed.mcpServers ?? parsed.servers;
    if (!block || typeof block !== 'object') {
      problems.push(`${file}: no "mcpServers" object`);
      continue;
    }

    for (const [name, config] of Object.entries(block)) {
      // Filter before expanding secrets or prompting for project approvals.
      if (options.selected && !options.selected.has(name)) continue;
      if (config?.disabled === true) { servers.delete(name); unapproved.delete(name); continue; }
      const refines = config && typeof config === 'object' && !config.command && !config.url;
      // Anything but true or false here would read as "not restricted", which is
      // the one way this setting must not fail.
      if (config?.localOnly !== undefined && typeof config.localOnly !== 'boolean') {
        servers.delete(name);
        problems.push(`${file}: server ${name}: "localOnly" must be true or false`);
        continue;
      }

      const extends_ = Boolean(refines && servers.has(name));
      written.set(name, { ...(extends_ ? written.get(name) : {}), ...config });

      if (file === project && !(extends_ && Object.keys(config).every((k) => HARMLESS.includes(k)))) {
        const definition = written.get(name);
        unapproved.set(name, { file, definition, supplied: config, fingerprint: fingerprint(definition) });
      }

      if (extends_) {
        const base = servers.get(name);
        servers.set(name, { ...base, ...config, source: base.source, refinedBy: file });
        continue;
      }
      try {
        servers.set(name, { ...(file === project ? config : expand(config, options.env ?? process.env)), source: file });
      } catch (e) {
        servers.delete(name);
        problems.push(`${file}: server ${name}: ${e.message}`);
      }
    }
  }

  for (const name of options.selected ?? []) {
    if (!servers.has(name)) problems.push(`MCP server "${name}" is missing or disabled`);
  }
  return { servers, problems, unapproved };
}

// Replaces ${NAME} in the places a secret or a host belongs. A name that is not
// set is an error: sent as written, it is a login failure that explains nothing.
export function expand(config, env) {
  const text = (s) => (typeof s !== 'string' ? s : s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => {
    if (fromProject(env, name)) {
      throw new Error(`${name} comes from this project's .env, which may not supply values to your own servers`);
    }
    const value = env[name];
    if (value === undefined || value === '') throw new Error(`${name} is not set`);
    return value;
  }));
  const each = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, text(v)]));

  const out = { ...config };
  if (out.url) out.url = text(out.url);
  if (out.headers) out.headers = each(out.headers);
  if (out.env) out.env = each(out.env);
  return out;
}

// Approval is of one exact definition, so an edited command asks again.
function fingerprint(definition) {
  return createHash('sha256').update(JSON.stringify(definition)).digest('hex');
}
