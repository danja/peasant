// Keep the full inventory for /tools and permission checks. Only the active
// declarations travel with each inference. Loading never executes a tool.
import { defineTool, ToolError } from '../tools/Tool.js';

export function activeTools(builtins, inventory, pins = new Set(), active = []) {
  active.length = 0;
  if (inventory.length <= 24 || inventory.every(t => pins.has(t.name))) {
    active.push(...builtins, ...inventory);
    return active;
  }

  const pinned = inventory.filter(t => pins.has(t.name));
  const optional = inventory.filter(t => !pinned.includes(t));
  const names = new Map(optional.map(t => [t.name, t]));
  const loader = defineTool({
    name: 'load_mcp_tools',
    description: 'Load MCP schemas before using scripts. Choose up to 12 exact names. '
      + 'Most recently loaded tools stay available. Options: ' + [...names.keys()].join(', '),
    mutates: false,
    parameters: {
      type: 'object', additionalProperties: false, required: ['names'],
      properties: {
        names: { type: 'array', items: { type: 'string' }, description: 'Exact MCP tool names to load.' },
      },
    },
    run({ names: requested }) {
      if (!requested.length || requested.length > 12) throw new ToolError('Choose 1 to 12 tools.');
      const selected = [...new Set(requested)].map(name => {
        if (!names.has(name)) throw new ToolError('Choose names listed in load_mcp_tools.');
        return names.get(name);
      });
      const recent = active.slice(fixed).filter(t => !selected.includes(t));
      active.splice(fixed, Infinity, ...[...recent, ...selected].slice(-12));
      return 'Available now: ' + active.slice(fixed).map(t => t.name).join(', ');
    },
  });
  active.push(...builtins, loader, ...pinned);
  const fixed = active.length;
  return active;
}
