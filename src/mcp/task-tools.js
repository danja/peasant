// A session owns its connections. A request only needs the schemas for the
// current job. Keep the tool array stable: the loop and /tokens both hold it.
import { isAbsolute } from 'node:path';
import { defineTool, ToolError } from '../tools/Tool.js';
import { loadServers } from './config.js';
import { connectServers } from './connect.js';
import { activeTools } from './catalog.js';

const formatTool = defineTool({
  name: "jiggy_format",
  description: "Read the song RDF guide before authoring session.ttl. Includes a Jiggy Turtle example and Valis song handoff. Works offline.",
  mutates: false,
  parameters: { type: "object", properties: {}, additionalProperties: false },
  async run() {
    const { songGuide } = await import("../jiggy/native.js");
    return songGuide();
  },
});

const words = text => String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';

export function matchesTask(text, name, terms) {
  const request = ' ' + words(text) + ' ';
  return [name, ...terms].some(term => words(term) && request.includes(' ' + words(term) + ' '));
}

export async function taskTools({
  builtins, policy, selected, signal, onFailure, onReady, ...options
}) {
  const { servers, problems, unapproved } = loadServers({ ...options, selected });
  for (const error of problems) onFailure({ name: '(config)', error });
  const eager = [];
  const deferred = new Map();
  for (const [name, config] of servers) {
    if (!selected && Array.isArray(config.when)) deferred.set(name, config.when.filter(s => typeof s === 'string'));
    else eager.push(name);
  }
  const mcpClients = [], mcpTools = [], mcpAlwaysAllow = [], tools = [];
  const pins = new Set(), taken = new Set(), attempted = new Set();
  const enabled = new Set(eager);
  const local = new Map(), starters = new Map(), resources = [];
  // Only install optional local integrations explicitly configured by the user.
  for (const [name, config] of servers) {
    if (config.integration === 'jiggy' && !unapproved.has(name)) {
      const { exportTool } = await import('../jiggy/export.js');
      local.set(name, exportTool);
      if (config.url?.split('?')[0] === 'http://127.0.0.1:8749/mcp') {
        const { studio, startTool, workspaceBrowser } = await import('../jiggy/studio.js');
        const browser = config.studioBrowser;
        const open = typeof browser === 'string' && isAbsolute(browser)
          ? url => workspaceBrowser(url, options.cwd, browser) : undefined;
        starters.set(name, startTool(async signal => {
          const resource = await studio({ signal, open });
          resources.push(resource);
          attempted.delete(name);
          const failures = await activate([name], signal);
          if (failures.length) throw new ToolError(failures.join(', '));
          return resource.downloads;
        }, Boolean(open)));
      }
    }
  }

  async function activate(names, signal) {
    const pending = names.filter(n => !attempted.has(n) && !mcpClients.some(c => c.name === n));
    for (const name of names) enabled.add(name);
    const errors = [];
    if (pending.length) {
      const subset = map => new Map([...map].filter(([n]) => pending.includes(n)));
      const definitions = { servers: subset(servers), unapproved: subset(unapproved), problems: [] };
      const result = await connectServers({ ...options, signal, definitions, taken });
      onReady();
      for (const n of pending) attempted.add(n);
      mcpClients.push(...result.clients);
      mcpTools.push(...result.tools);
      for (const name of result.pinned) pins.add(name);
      for (const name of result.alwaysAllow) {
        policy.rememberAllow(name);
        mcpAlwaysAllow.push(name);
      }
      for (const f of result.failed) {
        if (starters.has(f.name) && f.error === "fetch failed") {
          f.error = "Jiggy unavailable. Use jiggy_start for a paired studio or jiggy_format for offline help.";
        }
        onFailure(f);
        errors.push(f.name + ': ' + f.error);
      }
    }
    const base = [...builtins];
    if (deferred.size) base.push(select);
    for (const [name, tool] of local) {
      if (!enabled.has(name) || base.includes(tool)) continue;
      base.push(tool, formatTool);
      if (starters.has(name) && !mcpClients.some(c => c.name === name)) base.push(starters.get(name));
    }
    activeTools(base, mcpTools.filter(t => enabled.has(t.server)), pins, tools);
    return errors;
  }

  const select = defineTool({
    name: 'select_mcp',
    description: 'Activate relevant services for this request, including follow-ups. This loads tools without running them. '
      + [...deferred].map(([n, terms]) => n + ' (' + terms.slice(0, 5).join(', ') + ')').join(', '),
    mutates: false,
    parameters: {
      type: 'object', additionalProperties: false, required: ['servers'],
      properties: { servers: { type: 'array', items: { type: 'string' }, description: 'Exact service names.' } },
    },
    async run({ servers: names }, { signal }) {
      if (!names.length || names.some(n => !deferred.has(n))) throw new ToolError('Choose services listed in select_mcp.');
      const errors = await activate([...new Set(names)], signal);
      return [...errors, 'Available tools: ' + tools.map(t => t.name).join(', ')].join('\n');
    },
  });
  await activate(eager, signal);
  async function prepareTools(text, signal) {
    if (!deferred.size) return;
    enabled.clear();
    attempted.clear();
    for (const name of eager) enabled.add(name);
    const names = [...deferred].filter(([n, terms]) => matchesTask(text, n, terms)).map(([n]) => n);
    await activate(names, signal);
  }
  const closeResources = () => Promise.all(resources.map(resource => resource.close()));
  return { tools, mcpClients, mcpTools, mcpAlwaysAllow, prepareTools, closeResources,
    services: [...deferred.keys()], isActive: name => enabled.has(name) };
}
