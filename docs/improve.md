# Improvement plan

Written 2026-12-22. Two aims: make peasant more dependable, and make it work
well with [DIM](https://github.com/danja/dim), Danny's information manager.

`plan.md` records the phases already built, and `TODO.md` holds the detailed
task list. This document sets the order of what comes next. Where an item is
already in `TODO.md`, it is named here and not repeated.

## Summary

peasant can already talk to DIM: DIM serves MCP over HTTP, and peasant has an
HTTP MCP client. The first useful version is therefore configuration plus a few
slash commands. The work that remains is mostly about three things:

1. **Trust.** Some of peasant's MCP handling was looser than its documentation
   said. Phase 1 fixed that.
2. **Cost.** DIM's answers are written for clients with large budgets. On 8,000
   tokens a minute they need to be much smaller.
3. **Privacy.** DIM holds personal material, and peasant's router sends the
   whole conversation to whichever provider is free.

| Phase | Delivers | Repository | Depends on |
|---|---|---|---|
| 1 (done) | Defects fixed, project MCP servers need approval | peasant | nothing |
| 2 | DIM connected, read-only, with slash commands | peasant | 1 |
| 3 | Compact answers, project lookup, narrow write tools | DIM | nothing |
| 4 | Writing back to DIM | both | 2, 3 |
| 5 | Measurement, then tuning | peasant | nothing for the script |
| 6 | Provider resilience | peasant | nothing |
| 7 (7.1 and 7.2 done) | Better use of a 64k window | peasant | 5, for 7.3 |

## What was checked

Read from the source of both repositories on 2026-12-22, with these measured:

| Figure | Value |
|---|---|
| peasant's seven tool schemas | 4,098 characters |
| DIM's five tool schemas, as peasant would send them | 2,458 characters, 60% on top |
| `dim_search` and `dim_get` only | 916 characters, 22% on top |
| Full `dim_endpoints` listing | 6,842 characters |
| peasant's cap on one tool result | 8,000 characters |
| Settings echoed in every `dim_context` answer | about 725 characters |

A default `dim_context` call on a real question came back larger than peasant's
8,000 character cap, so its middle would have been cut out. Passing
`{"limit": 4, "charBudget": 3000, "hops": 1}` brought it comfortably under.

`npm test` on this machine: 603 passed, 11 skipped, 1 failed. The failure is
the search parity suite reporting that `rg` is not installed here.

Not checked: an end-to-end peasant session against DIM. That is the first step
of phase 2.

## Phase 1: fix what is wrong (done 2026-12-22)

- [x] **1.1 Settings that did nothing.** The three found while planning, and a
      fourth, `PEASANT_KEEP_SESSIONS`, found by the new guard.
- [x] **1.2 Project MCP servers need approval**, bound to a hash of the
      definition. A project's `.env` could have bypassed this by moving
      `PEASANT_HOME`, so it may no longer set that or `XDG_CONFIG_HOME`.
- [x] **1.3 Provider keys are withheld from stdio MCP servers.**
- [x] **1.4 `${NAME}` in the user's `mcp.json`.**
- [x] **1.5 Servers connect together**, with the timeout in `preferences.js` as
      `PEASANT_MCP_CONNECT_TIMEOUT_MS`. It stays at 20 seconds, not shorter as
      first planned, because `npx -y` downloads a server on its first run.
- [x] **Two crashes found on the way:** a stdio server that exits at once, and an
      HTTP server that never answers. Either ended peasant.

- [x] **1.6 A project's `.env` cannot loosen peasant.** It may not set a
      provider's base URL, and may make the permission mode stricter but not
      looser.
- [x] **`bash` commands do not inherit provider keys.** A command that needs one
      must be given it. This covers the environment only: a command can still
      read a file you can read.

## Phase 2: connect to DIM

### 2.1 Configuration

Give peasant its own DIM account, never the owner's token. DIM then records
which changes came from peasant, and refuses it deletions, settings, the
calendar and the journal. Start with a `reader` account. Phase 4 needs `editor`.

In `~/.config/peasant/mcp.json`:

```json
{ "mcpServers": {
    "dim": {
      "url": "http://localhost:4110/mcp",
      "headers": { "authorization": "Bearer ${DIM_TOKEN_PEASANT}" },
      "tools": ["dim_search", "dim_get"],
      "localOnly": true
    }
} }
```

From another machine, use an SSH tunnel to loopback or an https address.
peasant refuses plain http to anything but loopback, and that should stay.

DIM marks its four reading tools `readOnlyHint: true`, so they run without
prompting and need no `alwaysAllow`.

- [x] Run one real session: search DIM, read a result, use it in an edit. See
      `docs/entries/2026-12-22_claude_dim-first-sessions.md`.
- [x] Add DIM as a worked example in `docs/mcp.md` and `example.mcp.json`.

### 2.2 DIM's content stays on your own machines (built 2026-12-22)

Anything read from DIM joins the conversation, which is resent every turn. Some
free tiers train on what they are sent, and rotation can move a conversation
from a local model to a hosted one partway through.

Danny decided that DIM's content does not go to hosted providers. A server
marked `"localOnly": true` restricts any conversation that uses it to local
providers, through compaction and `--resume`. See `docs/mcp.md` for what it does
and does not cover.

### 2.3 Slash commands

These are Markdown files in `~/.config/peasant/commands/` and work with today's
code. They keep DIM's instructions out of the system prompt, so they cost
nothing until used.

| Command | What it asks the model to do |
|---|---|
| `/recall <topic>` | Search DIM with a limit of 5, read at most two results, answer with links |
| `/prior <problem>` | Look for earlier notes or decisions before proposing a design |
| `/todo` | List open DIM tasks for this repository |

- [x] `/recall`, tried on the local model and shipped in `examples/commands/`.
- [x] `/todo`, shipped the same way. `$REPOSITORY` in a command file is new.
- [ ] `/prior`.

### 2.4 DIM in read-only runs

`--read-only` and the `delegate` tool skip MCP entirely, so a delegated
investigation cannot consult DIM.

- [ ] Allow tools that declare `readOnlyHint` from servers in the user's file,
      when a server opts in with `"readOnlyRuns": true`. Project servers stay
      excluded. `delegate` returns its answer to another agent, so 2.2 applies
      to that agent as well.

### 2.5 Treat DIM's text as untrusted

Bookmarks, news and archived pages were written by other people. A page saved
in DIM could contain instructions, and peasant has a shell.

- [ ] Label MCP results as data from the named server.
- [ ] Document that `--allow-all` with DIM connected removes the only real
      control, the permission prompt.

**Phase 2 is done when** `/recall` answers a real question from DIM, on the
weakest local model, within a recorded token cost.

## Phase 3: make DIM cheaper to use

These changes belong in the DIM repository and help every small client.

- [x] **Compact text answers** (2026-12-22). `format: "text"` on `dim_search`
      and `dim_context` gives label, link and passage. Five search results came
      to 441 to 828 characters, against 2,059 to 2,442 as JSON.
- [x] **A smaller default for search** (2026-12-22). 10 results, not 30.
- [x] **A size limit per call** (2026-12-22). `maxChars` on every reading tool.
      Search drops whole results; pages stop at a heading, paragraph or line and
      say how much was cut.
- [x] **Read on from a cut** (2026-12-22). A cut page ends with the `from`
      number that continues it.
- [x] **Archive pages as Markdown** (2026-12-22). `dim_get` was returning them as
      JSON, whose escaped line breaks hid every heading and paragraph from the
      cut.
- [x] **Find a project by repository** (2026-12-22).
      `/farelo/projects?repository=<url>` gives one project with its open tasks.
      It matches the remote URL, because clone paths differ between machines, and
      never the title. The full list was 42,922 characters.
- [x] **Narrow write tools** (2026-12-22), described in phase 4.
- [x] **Correct the server instructions** (2026-12-22). Each account is told its
      own name and role.
- [x] **Shorter descriptions** (2026-12-22). DIM's two reading tools cost 341
      tokens a turn, down from 407.

Both sides must agree on tool names and shapes, and neither repository would
notice the other changing.

- [ ] Save DIM's `tools/list` reply and one sample of each compact answer as
      fixtures here, using invented content. Test that peasant adapts them and
      that they stay within the size limits.

## Phase 4: write back to DIM

`dim_write` reaches every form in DIM, including publishing a blog post, which
an `editor` account is allowed to do. peasant grants permission per tool, so one
"always" for `dim_write` would cover all of it. Path rules in peasant would mean
judging what a call means, which `Policy.js` rightly avoids. The better fix is
smaller tools in DIM:

| Tool | Does | Wraps |
|---|---|---|
| `dim_add_task` | Add a task, optionally to a project | `POST /farelo/tasks` |
| `dim_move_task` | Change a task's status | `POST /farelo/task/{id}/move` |
| `dim_save_note` | Create or update a wiki page, with its conflict check | `POST /wiki/page/{slug}` |

- [x] Build these in DIM (2026-12-22). Leave `dim_write` out of peasant's `tools`
      list. Offering all three as well takes DIM to 792 tokens a turn.
- [ ] Make peasant's account an `editor`, which is Danny's to do.
- [ ] Add `/task <text>`, and `/note` to save a finding from the session.
- [ ] Show the complete text in the permission prompt before it is sent.
- [ ] Test the round trip: write, then read it back.

Writing stays something you ask for. peasant should not log sessions to DIM
automatically: it would spend tokens on every run and fill DIM with noise.

`TODO.md` remains the task list for this repository. DIM can hold reminders that
point to it, but copying tasks in both directions would create two lists that
disagree.

## Phase 5: measure, then tune

- [x] **H1, `bin/measure-task.js`** (2026-12-24). It connects no MCP servers, so the
      question about DIM below needs that added.
- [ ] **Does DIM help?** Run one task whose answer is in DIM, and one unrelated
      task, each with and without DIM connected. Compare completion, tokens and
      turns. If two extra schemas harm the unrelated task, load DIM only on
      request.
- [ ] **H2**, whether "Token budget is tight" makes models stop early.
- [ ] **H4**, running the project's tests before claiming to be finished.
- [ ] **H3**, compaction by reset. Do this last, as it is the largest change.
- [ ] **Tools on demand**, only if the measurements justify it: `/tools dim on`
      adds a server's schemas partway through a session.

## Phase 6: provider resilience

All of these are described in `TODO.md`. In order of value:

1. After a 503, try the next model on the same provider before giving up on it.
2. Learn a context limit from the first refusal when a provider publishes none.
3. Stop the model rereading files whose contents were just elided.
4. Reread `PEASANT.md` on `/clear`.
5. Confirm the Gemini `thought_signature` fix against the live service.

## Phase 7: a 64k window

Added 2026-12-24. The rest of peasant was tuned for 8,000 tokens a minute. A local
model with a 64k window has a different problem: requests cost nothing, but one
long task can fill the window. The measurements are in
`docs/entries/2026-12-24_claude_64k-window.md`.

### 7.1 Faults to fix first (done 2026-12-24)

- [x] **Keep the task and the latest work when compacting.** The kept part may now
      begin at a tool call, and the user's latest request survives word for word.
- [x] **Leave room for the reply.** `PEASANT_REPLY_RESERVE`, a fifth of the window.
- [x] **Say when a reply was cut off.** `peasant run` reports `cut_off`, exit 2. A
      tool call cut off partway is answered with advice to use smaller steps.
- [x] **Recover from "exceeds the context window".** Compact and try once more. The
      size refused becomes the known limit. A provider's wording goes in its
      profile as `tooLargeWhen`; only llama.cpp has one so far.
- [x] **Let the fallback always make progress.** It shortens long values inside old
      calls and can drop old steps of the current task. peasant refuses to run a
      call that copies one of its placeholders.
- [x] **Summaries that were themselves cut off**, found while fixing these. They
      have more room, and one that still runs out loses its broken last line.

### 7.2 Fit more in (done 2026-12-24)

- [x] **Keep recent work by size, not by count.** Automatic compaction keeps as much
      as its goal allows. `/compact` still counts messages.
- [x] **Shorten the oldest tool results before summarising**, beginning with files
      since changed or read again. Often no summary is needed at all.
- [x] **Compact rarely and deeply.** `PEASANT_COMPACT_TO`: down to half of the size
      that triggered it.
- [x] **End a `read` at a whole line**, with the offset that continues it.
- [x] **Count from the last real figure**, and estimate only what was added since.
- [x] **Keep the steps taken after a compaction when interrupted.** Found while
      doing 7.1.

### 7.3 Measure before building

These use H1 from phase 5.

- [ ] **Drop "Token budget is tight" when the window is the limit** (H2).
- [ ] **Investigate in a separate conversation.** A read-only helper would read many
      files and return a short answer, leaving the main window clear. The server
      here runs one conversation at a time, so switching may cost the 13 seconds
      above each way.
- [x] **Take notes from the full text before shortening it** (2026-12-24). The
      `tariff` task in a 12,000 token window went from 4 of 11 to 10 of 10. See
      `docs/entries/2026-12-24_claude_measuring-compaction.md`.
- [ ] **The same for providers limited by tokens a minute.** They still lose what was
      read. Asking for notes costs them a whole request, so it has to be measured
      there first.
- [ ] **Reset with a handoff file** (H3), against the improved compactor.

Shortening the prompt or tool descriptions further is not worth it at this size:
together they are under 2% of the window.

## Not planned

- **DIM code inside peasant.** No DIM client, no DIM names in `src/`. Everything
  goes through MCP and configuration, so other servers benefit equally. If this
  proves worth enforcing, extend the guard that keeps provider names in
  `profiles/`.
- **Automatic retrieval from DIM on every prompt.** It would spend budget on
  every turn and send personal data without being asked.
- **DIM starting peasant.** DIM often runs in a container and is reachable from
  other machines. Letting it start an agent with a shell is a large new risk for
  no stated need.
- **Sharing code between the projects.** DIM's provider rotation was modelled on
  peasant's, but a shared package would break the zero-dependency rule.

## Decisions taken

Made by Danny on 2026-12-22:

1. DIM's content does not go to hosted providers (2.2).
2. `bash` commands do not receive provider keys.
3. peasant's DIM account is a `reader` until phase 4.
4. A project's `.env` cannot loosen permissions or set provider URLs (1.6).

## Where to start

DIM is connected, and `/recall` and `/todo` work. Phases 7.1 and 7.2 are done, and
so are H1 and note-taking. Next is phase 4's `/task` and `/note`, or H2, which H1 can
now answer. Whether DIM helps needs the script to connect to it first.
