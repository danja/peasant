# peasant

A general-purpose terminal harness for language models on modest hardware.

The same shape as OpenCode, Claude Code or Codex, built under two constraints
that are the whole point of it:

1. **It runs on an Athlon II.** A 2010 AMD K10 at `x86-64-v1` — no SSSE3, no
   SSE4.1, no SSE4.2, no AVX. The alternatives die there with `SIGILL` before
   printing anything.
2. **It runs on free API tiers.** Where the budget is 8,000 tokens a *minute*,
   not a context window you will never reach.

Zero runtime dependencies. Zero dev dependencies. Node ≥ 22.

## Why the alternatives crash, and this does not

It is Bun, not Node. Bun's `x64-baseline` build still requires SSE4.2
([oven-sh/bun#14745](https://github.com/oven-sh/bun/issues/14745)), and OpenCode
and current Claude Code both ship as Bun-compiled binaries. Claude Code
[#85571](https://github.com/anthropics/claude-code/issues/85571) is the
controlled experiment: on a pre-SSE4.2 CPU the Bun binary dies while the last
pre-Bun npm release runs fine under plain `node`.

Measured on the target machine, 2026-09-12: **every Node major from 18 to 26
passes all fourteen probe checks**, zlib and AES-GCM included, and an
interactive session runs and answers. Nothing bends for the processor beyond
the rule against Bun — no V8 flags, no build from source.

```sh
node bin/probe-runtime.js     # fourteen checks, each in its own process
./bin/probe-node-matrix.sh    # the same against Node 18 through 26
```

## Getting started

```sh
git clone https://github.com/danja/peasant && cd peasant
mkdir -p ~/.config/peasant && cp example.env ~/.config/peasant/.env
$EDITOR ~/.config/peasant/.env        # add one key; Groq and Mistral are free

./peasant doctor                      # what it found and what it will use
./peasant                             # an interactive session
```

Keys belong in `~/.config/peasant/.env`, not in the project you are working on —
the working directory is the workspace peasant works *on*. A project `.env` can
still pin a model or provider for work done there, and a real environment
variable beats both.

### Using it on another repository

peasant works on whatever directory it is started in, so there is nothing to
set up per project:

```sh
cd ~/some/other/repo
/path/to/peasant/peasant
```

The launcher resolves its own location and leaves the working directory alone,
so the directory you run it *from* is the one it works on. That also means a
symlink is enough to put it on the PATH — it follows the link back to the
checkout:

```sh
ln -s /path/to/peasant/peasant ~/.local/bin/peasant   # then just: peasant
```

`cd /path/to/peasant && npm link` also works, since `peasant` is declared as a
bin. `node /path/to/peasant/bin/peasant.js` remains the same thing with nothing
in front of it.

**Check what a repository costs you before settling in.** `peasant doctor` in
that directory reports the fixed per-turn cost, which includes any context file
it found:

```
~2680 tokens before anything is said (7 tool schemas + system prompt), resent on every turn
  including 6661 chars from /some/other/repo/AGENTS.md
```

That example is real, and 2,680 tokens is a third of Groq's per-minute budget
spent before you have said anything. Two ways out, if turns start stalling:
put a provider with headroom first, or give peasant a shorter file of its own —
`PEASANT.md` wins over `AGENTS.md`, so the long one can stay for other tools.

```sh
PEASANT_PROVIDERS=mistral,groq peasant        # 625,000 tokens/minute, measured
```

## Commands

```
peasant                  an interactive session
peasant --resume [id]    continue the last session here, or one by id
peasant ask <prompt>     one question, streamed — no tools, no file access
peasant run <task|->     one task, with tools, or read the task from piped stdin
peasant sessions         list kept sessions
peasant mcp              configured MCP servers and the tools they offer
peasant mcp-server [dir] serve Peasant as a read-only subagent over MCP stdio
peasant providers        which providers are configured, and their budgets
peasant models           the chat models each provider offers
peasant doctor           runtime, search engine, configuration, cost per turn
```

In a session: `/help`, `/clear`, `/compact`, `/rewind`, `/providers`, `/tools`, `/tokens`,
`/turns`, `/allow`, `/exit`. A trailing `\` or an unclosed ``` fence continues a line, so pasting a
function is one turn rather than eight.

`/rewind` restores the conversation to before its most recent interactive task
and puts the original input back in the terminal prompt. The checkpoint
survives compaction and resume. File changes stay on disk.

`/turns 80` lets one task take 80 turns, for this session. The default is 25, or
`PEASANT_MAX_TURNS`. A task that stops at the limit keeps its conversation, so
raise it and type `continue`.

### Running from scripts

```sh
printf '%s\n' 'Review the error handling in src/' | peasant run --read-only --answer-only --timeout=120 -
peasant run --read-only --json "Summarize the tests in this repository"
```

`--read-only` offers `read`, `ls`, `glob`, and `grep` and skips MCP startup.
`--answer-only` prints the final answer on success. `--json` writes one JSON
event per line to stdout. Both modes send the human-readable trace to stderr.
Choose one output mode per run.

| JSONL event | Fields besides `type` |
|---|---|
| `run.started` | `schema` (currently `1`) |
| `run.session` | `session`, the ID of the saved transcript |
| `turn` | `number`, starting at 1 |
| `provider` | `name` |
| `tool.started` | `name` |
| `tool.completed` | `name`, `ok` |
| `run.completed` | `status`, `exit_code`, and `answer` on success |

| Exit code | Completion status | Meaning |
|---|---|---|
| 0 | `done` | The model gave a final answer |
| 1 | `empty_reply` | The model returned repeated empty replies |
| 2 | `turn_limit` or `timeout` | The run reached its turn limit or deadline |
| 2 | `cut_off` | The final reply ran out of room and is incomplete |
| 64 | `usage` | The task or invocation needs correction |
| 70 | `error` | A runtime error stopped the run |
| 130 | `interrupted` | The run was interrupted |

Errors caught before `run.started`, such as conflicting output flags, exit
with a diagnostic on stderr. Once a run starts, use `run.completed` for its
final outcome.

`--timeout=SECONDS` sets a wall-clock deadline from 1 to 86,400 seconds.
Streaming provider requests have a separate idle limit of 60 seconds while
waiting for headers or the next body chunk. Set `PEASANT_STREAM_IDLE_MS` to
change that interval.

## Providers

Seventeen profiles. Thirteen speak the OpenAI chat-completions shape: Groq,
Mistral, Cerebras, OpenRouter, Google AI Studio, Hugging Face, NVIDIA, Together,
Ollama Cloud, the Kilo gateway, Z.ai, and local Ollama and llama.cpp. Anything
else speaking that shape works too; adding one is a file. Ollama Cloud, Kilo and
Z.ai were added from documentation and are **unverified**; Kilo needs no key.

`opencode` (OpenCode Zen) speaks the OpenAI Responses format. Its free model
refuses any client but OpenCode's own, so only Zen's paid models could work.

Three more do not speak chat completions. `anthropic` speaks the Anthropic Messages format with an ordinary
API key; `claude-code` reaches the same endpoint by borrowing the OAuth token
Claude Code stores on this machine; `codex` speaks the OpenAI Responses format
with the Codex CLI's token. None of the three is enabled unless you name it in
`PEASANT_PROVIDERS`, because none of them is free — the first bills per token,
and the other two spend a subscription, which is also outside what Anthropic's
and OpenAI's terms permit for a third-party client. All three are **unverified**
for inference. Read the blocks in `example.env` before turning any on.

**Providers rotate automatically.** They are tried in `PEASANT_PROVIDERS` order
and peasant moves on when the current one is rate limited, unavailable or
failing — because Groq allows 8,000 tokens a minute and Mistral 625,000
(measured), so the difference between stalling and not is usually just asking
someone else. A provider answering 401, 402 or 403 is retired for the session;
a 400 is not retried anywhere, because every provider would say the same.
`PEASANT_ROTATE=off` pins everything to the first.

Rotation has been seen finishing a task the first provider ran out of budget
halfway through, without the user doing anything.

**No rate limit is ever a constant here.** Every published figure for these
tiers turned out to be wrong — Groq documents 6,000 tokens a minute and reports
8,000 — so limits are read from `x-ratelimit-*` response headers, whose names
differ per provider and which five of the seven hosted providers measured so far
do not send at all. See [`docs/providers.md`](docs/providers.md).

## Token economy

Measured against a live provider, not estimated:

| | tokens |
|---|---|
| Empty request | 72 |
| System prompt | 132 |
| Seven tool schemas | **738** |
| Fixed cost, every turn | **942** |

Nearly 12% of a per-minute budget before a word is said. So:

- tool results are truncated head-and-tail, and file reads stop at a whole line
  and say where to continue;
- `grep` returns matching *lines*, not matching files, because "it is in these
  twelve files" costs a second round trip;
- the conversation is compacted when it passes a fraction of whichever limit
  binds — the rate limit or the context window, whichever is smaller. Where
  the window binds, the model writes notes first, with everything still in view.
  Where the rate limit does, old tool results are shortened, and a summary is asked
  for only if that is not enough;
- the token estimator starts from measured constants (code is **twice** as dense
  as prose) and then calibrates against `usage.prompt_tokens` on every response.
  In a live session it settled at a 0.90 correction after sixteen responses.

## Telling it about your project

A `PEASANT.md` in the repository — or an `AGENTS.md`, the cross-tool convention
— is folded into the system prompt, as is a personal
`~/.config/peasant/PEASANT.md` that applies everywhere. This is the cheapest
thing available for improving output on a weak model: telling it the conventions
of the repository it is in beats any amount of prompt engineering in the
abstract.

It is capped at 8,000 characters and the session header states the size, because
all of it is resent on every turn — see "Using it on another repository" above
for what that costs in practice.

`CLAUDE.md` is deliberately not read: it is addressed to a different agent with
different tools, and following instructions written for someone else is worse
than having none. Where a repository symlinks `CLAUDE.md` to `AGENTS.md` the
content is shared anyway, which is fine — the rule is about not *assuming* one
file speaks for another.

## Commands of your own

A markdown file under `.peasant/commands/` becomes a slash command:
`review.md` is `/review`. A leading `# ` line is its description for `/help`,
and `$ARGUMENTS` is replaced by whatever followed the name — or appended, if the
file does not mention it.

```markdown
# Review a diff our way
Look at the staged diff. Comment only on correctness and naming.
$ARGUMENTS
```

`$REPOSITORY` is replaced by the web address of the project's git remote, without
any user name or token in it. If there is none, the command says so and does not
run. `examples/commands/` has two that use [DIM](docs/mcp.md#worked-example-dim),
three that [write, check and revise songs](docs/mcp.md#worked-example-songs),
and two that [build and revise a synthesiser instrument](docs/mcp.md#worked-example-instruments).

## MCP

Run `peasant mcp-server /absolute/path/to/repo` to let Codex or another MCP
client delegate read-only repository tasks to Peasant. The caller receives the
answer and a saved Peasant session ID. See [subagent setup](docs/mcp.md#using-peasant-as-a-subagent).

Both transports: **stdio** for a local server and **Streamable HTTP** for a
remote one. About 400 lines, no dependency. Configure in
`~/.config/peasant/mcp.json` or `.peasant/mcp.json` using the same shape every
other MCP client uses — see `example.mcp.json` — and run `peasant mcp` to see
what loaded.

### Automatic tool selection

Start `peasant` normally. Give a server a `when` array in your MCP configuration
to connect it on the first relevant request. Peasant matches the service name
and whole phrases, ignoring case and punctuation. Each new user request gets
a fresh selection. A request can use several services, and the model can call
`select_mcp` to bring in another service or resume a task. Servers without
`when` keep their usual startup behavior. Connections are reused until exit.

For example, add `"when": ["my notes", "bookmarks", "my calendar"]` to
the existing DIM entry. A question about bookmarks can then use DIM, a coding
question can use the built-ins, and a request about project notes and a song
can use both DIM and Jiggy. Tool selection doesn't erase conversation history.
Start a new session to separate contexts. Use `localOnly` for MCP results that
must stay with local models.

`/tools` shows automatic services and the active inventory. With more than 24
active MCP tools, the model gets a compact name catalog and the tools named
in each server's `pin` array. Use the server's original names. The model
can call `load_mcp_tools` to load up to 12 other schemas at a time.
Selection and pinning preserve project approvals, tool filters and permissions.

Optional overrides work with interactive sessions, `run` and `mcp`.
`peasant --mcp=dim` connects just DIM, `--mcp=dim,jiggy` connects both,
and `--mcp=none` disables MCP. `peasant mcp` checks all configured services.
`ask` and read-only runs never start MCP servers.

After compaction Peasant checks the tool lists again. On a broken connection
it attempts to reconnect without replaying the interrupted call. Check the
project before repeating a write. If tool declarations change, restart Peasant.


### Jiggy and REAPER

Enable the Jiggy example in your **user** MCP file. The optional exporter and
studio load code from a trusted local Jiggy checkout with its dependencies
installed. The default is `~/github/jiggy`. Set an absolute `JIGGY_HOME`
in the shell to use another checkout.

For song RDF, `jiggy_format` reads `docs/song-rdf.md` from Jiggy on demand,
even offline. It distinguishes Jiggy sessions from Valis songs.

Ask Peasant to create a piece in Jiggy, audition it and export it to REAPER.
Peasant connects to the local bridge when available. If the bridge is offline,
`jiggy_start` can open a fresh paired studio. It runs until Peasant exits.
Save before exiting. With `studioBrowser` set to the absolute path of Chrome,
the new studio uses a separate profile and saves files in a fresh `Jiggy-*`
directory in the workspace. An existing tab or a default browser uses its own
download location. The agent can only export files inside its workspace.

`jiggy_export` writes to a new directory. The offline command needs neither
a running bridge nor a model.

```sh
peasant jiggy-export "Furnace Relay.zip" NewExport intent.json
```

The optional JSON file maps track IDs to zero-based MIDI channels under
`channels`. The output is `From Jiggy.RPP` with relative WAV references.
Supported inputs include a session ZIP with WAV media or MIDI-only Turtle,
markers, regions, controllers, stepped tempo and step/linear master gain and
pan. Bounce plugin chains and buses to plain audio tracks, expand loops and
scenes, and simplify changing meters and smooth curves before transferring.
MIDI tracks need instruments in REAPER.

For REAPER, `mcp_reaper_batch_automation` accepts up to 512 points with
`track_index`, `position` in seconds and either `value_db` or `pan` per point.
A failed batch may have made partial changes.

A server's tools become indistinguishable from built-in ones: same permission
policy, same token accounting. Anything a server does not declare read-only is
treated as mutating and asks before running, because `readOnlyHint` is optional
in MCP and the cost of guessing wrong that way is one extra prompt. Most servers
declare it on nothing, so a server's block can list `alwaysAllow` for the tools
you are happy to run unattended. Otherwise the prompt asks first whether to
allow every MCP tool, then every tool from that server, then the one call, and
records the answers per workspace in `~/.peasant/permissions.json`.

`docs/mcp.md` has a worked example translating a real Claude Code configuration,
including the table for `~/.claude.json` → peasant.

Only tools are implemented. Resources and prompts are absent rather than
half-present. See [`docs/mcp.md`](docs/mcp.md).

## What it will and will not touch

`read`, `write`, `edit`, `ls`, `glob` and `grep` are confined to the directory
peasant was started in, symlinks resolved, and refuse anything outside it.
Anything that changes something asks first unless you pass `--allow-all`.

`bash` is the exception, and deliberately: it runs with the workspace as its
working directory but can reach anywhere you can. That is what a shell is. The
confinement is a guard against accident rather than a sandbox, and the
permission prompt is the real control.

## Search

`grep` uses a ripgrep already on your PATH, and a pure-JavaScript engine
otherwise. It never *ships* a binary — a prebuilt binary is the thing this
project exists to avoid. `tests/unit/search-parity.test.js` runs both engines
over the same tree and asserts identical output, because otherwise the same
question would give two people different answers.

## Testing

- `npm test` runs the guard and unit suites, using local fake servers for
  provider and MCP tests.
- `npm run test:compat` runs the CPU and runtime probe using the Node binary
  on your PATH.
- `PEASANT_LIVE_PROVIDER=<name> npm run test:live` checks that the selected
  provider's configured model makes a valid tool call. It uses that account's
  quota and skips when the provider is unset.

| Rule | Enforced by |
|---|---|
| Zero dependencies, runtime and dev | `tests/guard/no-runtime-deps.test.js` |
| No native addons, WASM or prebuilt binaries — by magic number, not extension | `tests/guard/no-native.test.js` |
| `engines.node` matches the measured floor | `tests/guard/engines.test.js` |
| No provider named outside `src/provider/profiles/` | `tests/guard/profile-coverage.test.js` |
| A tool's advertised schema is the one that validates | `tests/guard/tool-schema.test.js` |
| All terminal output through `src/ui/Terminal.js` | `tests/guard/no-raw-stdout.test.js` |
| Every tunable documented in `example.env`, both directions | `tests/guard/example-env.test.js` |
| Every test suite has a test file and belongs to one script | `tests/guard/suite-coverage.test.js` |
| `.gitignore` cannot swallow a fixture | `tests/guard/gitignore.test.js` |
| Every standing document listed in `docs/index.md` | `tests/guard/docs-index.test.js` |

Rate limits and context windows have no guard because they have nowhere to
live: `RateLimiter` holds no limit values, profiles hold only header *names*,
and `src/config/preferences.js` is the only home for a tunable.

## Documentation

- [`docs/architecture.md`](docs/architecture.md) — the design
- [`docs/plan.md`](docs/plan.md) — phases and what each delivered
- [`docs/providers.md`](docs/providers.md) — what the providers actually do, measured
- [`docs/runtime-baseline.md`](docs/runtime-baseline.md) — which Node builds run, and how that was measured
- [`docs/target-machine.md`](docs/target-machine.md) — the hardware
- [`CLAUDE.md`](CLAUDE.md) — house rules
- [`MISTAKES.md`](MISTAKES.md) — what went wrong and what now prevents it

MIT.
