# Claude : MCP permission ladder, recorded

Asked for: when an MCP tool needs permission, ask first whether all MCP tools
should be allowed, then whether the requesting server should be, then the
specific call — and record the responses.

## What changed

- `src/permission/Grants.js` (new) — the record, `~/.peasant/permissions.json`
  (`$PEASANT_HOME` honoured, via `dataDir()` now exported from `Store.js`).
  Keyed by workspace root: a server is known only by its configured name, and a
  project's `.peasant/mcp.json` can reuse a trusted name with another command.
  Written whole via temp file + rename, mode 0600. Malformed → error naming the
  file, since it is peasant's own.
- `defineTool` takes `server` (null for built-ins); `adaptTool` sets it.
- `Policy` — `decide()` allows an MCP tool if all-MCP, its server, or the tool
  itself is recorded as allowed. `questions(tool)` lists the broad questions
  not yet answered; `record(tool, answer)` writes them.
- `Prompt.ask(tool, args, questions)` — asks each broad question y/n; a yes
  stops there. Enter is not an answer to a broad question; Escape/Ctrl-C
  refuses the call without recording.
- `peasant mcp` builds the same policy, so "(asks first)" reflects recorded
  answers, and lists what is recorded for the directory.

## Recorded vs not

| Answer | Recorded |
|---|---|
| yes / no to "every MCP tool" | yes |
| yes / no to "every tool from <server>" | yes |
| `a` (always) for the tool | yes |
| one-off `y` / `n` for the call | no |

Built-in tools are unchanged: "always" still lasts the session only.

## Tests

`tests/unit/mcp-permission.test.js`: write and read back across instances,
per-workspace isolation, malformed file, the ladder end to end, Enter and
Escape on broad questions. 92/92 pass across the permission, agent and MCP
suites. Five failures in the full `npm test` predate this change (no `rg`
here, missing compat/live directories, example.env and profile captures).
