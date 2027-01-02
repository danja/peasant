# MCP

peasant is an MCP client over **both** transports: stdio for a local server, and
Streamable HTTP for a remote one. Roughly 400 lines and no dependency — it is
JSON-RPC 2.0 and a handshake, and a dependency that speaks to arbitrary external
servers is the last one worth taking on trust.

Only **tools** are implemented. Resources and prompts are absent rather than
half-present, so nothing pretends to support them.

## Using Peasant as a subagent

Peasant can also serve a `delegate` tool over stdio. Register one workspace
with Codex using the full path to the Peasant executable and repository.

```sh
codex mcp add peasant -- /absolute/path/to/peasant mcp-server /absolute/path/to/repo
codex mcp list
```

In the next Codex session, ask it to use Peasant to investigate a specific
question, such as “Use Peasant to trace where provider errors are classified.”
Set `tool_timeout_sec = 130` in Codex's `[mcp_servers.peasant]` config if its
timeout is shorter than Peasant's two-minute task deadline. [Codex configuration reference](https://developers.openai.com/codex/config-reference)

`delegate` takes one argument, `task`, and starts a fresh conversation.
The structured result includes `status`, `exit_code`, and `session` when a
transcript was started. On success it also includes `answer`. Peasant accepts
one task at a time per server process. If the caller cancels an active
request or closes the connection, Peasant aborts the task.

The workspace is fixed at startup. It defaults to the server's working
directory if you omit the path. Peasant reads its usual provider configuration
for that workspace and uses the configured provider's quota. The agent can
read and search workspace files. Shell commands, file edits, and downstream
MCP tools are unavailable in delegated tasks. Peasant still writes its normal
session transcript, and a hosted provider receives the task and any retrieved
content needed for the answer.

## Configuring

Two files, layered exactly like `.env` and for the same reason — a server you
always want belongs with peasant, one specific to a repository belongs with that
repository:

```
~/.config/peasant/mcp.json     (or $PEASANT_HOME/mcp.json)
./.peasant/mcp.json
```

The project file wins by name, so a repository can replace a global server
without disabling it everywhere. The shape is the one every other MCP client
uses, so a block copies across without translation — see `example.mcp.json`.

```json
{ "mcpServers": {
    "files":  { "command": "npx", "args": ["-y", "some-server"], "env": {} },
    "remote": { "url": "https://example.com/mcp", "headers": {} }
} }
```

`command` means stdio, `url` means HTTP, and declaring both is an error rather
than a preference to guess at. `"disabled": true` removes a server. A malformed
file is reported by name — silently ignoring it means a server that simply never
appears and nothing saying why.

### Keeping tokens out of the file

In your own `mcp.json`, `${NAME}` in `url`, `headers` or `env` is replaced from
the environment or your `.env`:

```json
{ "mcpServers": { "notes": { "url": "https://example.com/mcp", "headers": { "authorization": "Bearer ${NOTES_TOKEN}" } } } }
```

A name that is not set is reported and that server is not started. This does not
work in a project's file, and a project's `.env` cannot supply the value: either
would let a repository send your keys to an address it chose.

### Keeping a server's content on your own machines

`"localOnly": true` marks a server whose results must not reach a hosted
provider:

```json
{ "mcpServers": { "notes": { "url": "http://localhost:4000/mcp", "localOnly": true } } }
```

Once one of its tools has run, that conversation goes only to local providers
(`ollama` and `llamacpp`). peasant stops with a message if none is available,
and will not call the tool in the first place. The restriction covers summaries,
is saved with the session and cannot be lifted. `/clear` starts afresh.

"Local" means the profile, not the address: pointing `LLAMACPP_BASE_URL` at
somebody else's server defeats it. Ollama's own cloud models are recognised by
name and refused. It does not stop content leaving by other routes, such as a
`bash` command or another MCP server the model passes it to. Those are what the
permission prompt is for.

### Servers a repository defines

peasant asks before starting a server that a project's `.peasant/mcp.json`
defines, or one of yours that it changes. It shows the command or URL and
everything else the project supplied. The answer is kept in `permissions.json`
for that exact definition, so an edited command asks again. Choosing `tools` or
setting `disabled` needs no approval.

With no terminal the server is skipped and reported. `--allow-all` does not
approve it: run `peasant mcp` in that directory once to answer.

### Offering fewer tools

Every tool's schema is resent on every turn. A server with seventy tools costs
thousands of tokens a turn, though a task uses a handful. `tools` lists the
server's own tool names to offer; the rest are left out:

```json
{ "mcpServers": { "valis": { "url": "http://localhost:7676/mcp", "tools": ["read_song", "render_song"] } } }
```

A name the server does not offer is reported by `peasant mcp`, not skipped.

A block in a later file that names neither `command` nor `url` refines the
server of that name instead of replacing it, so a repository can narrow a
global server without repeating its command, URL or token:

```json
{ "mcpServers": { "valis": { "tools": ["read_song", "render_song"] }, "reaper": { "disabled": true } } }
```

`peasant mcp` lists what loaded, what each server offers, and which tools will
ask before running.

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

## Worked example: DIM

[DIM](https://github.com/danja/dim) is a personal information manager. Give
peasant an account of its own with the `reader` role, put that token in
`~/.config/peasant/.env`, and add this to `~/.config/peasant/mcp.json`:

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

Its two tools cost 341 tokens a turn, measured. `./install.sh`
installs `examples/commands/recall.md` as a `/recall` command that searches DIM and
answers with links.

`todo.md`, in the same place, gives `/todo`: the open tasks of the DIM project
whose Repository field is this repository's remote. DIM does not match on names,
so a project without that field is not found, and `/todo` says so.

Measured on four real projects of 16 to 36 open tasks: every task listed, in
order, for 5,197 to 9,536 tokens.

## Worked example: songs

[Valis](https://github.com/danja/valis) is a synthesiser with an MCP server that
also writes, renders, checks and mixes songs. Four commands in
`examples/commands/` use eight of its 57 tools:

| Command | What it does |
|---|---|
| `/song <what it should be like>` | Turns the request into three to five promises that can be measured, writes a song, renders it, tests the promises and checks it as music, revises it at most twice, and mixes `v1` |
| `/song-check <song.ttl>` | Reports loudness, sections and hints, and changes nothing. `jiggy` or `reaper` in place of a file checks what is open there |
| `/lyrics <song.ttl> <what it is about>` | Writes words and a tune for a finished song, sung as a guide by a synthetic voice, and mixes a version with it. Valis must be built with the voice (`VALIS_WITH_GECKO`) |
| `/song-revise <song.ttl> <what to change>` | Makes one change, has Valis list what moved, and mixes the next version |

Run `./install.sh` in the checkout to install them, and start Valis,
which starts its MCP server. Then put this in `.peasant/mcp.json` of the folder
that holds the songs in `artifacts/`, and run `peasant mcp` there once to approve it:

```json
{ "mcpServers": {
    "valis": {
      "url": "http://localhost:7676/mcp",
      "tools": ["edit_song", "build_song", "check_song", "mix_song", "tune_mix", "find_sounds", "freesound_search", "freesound_download"]
    }
} }
```

Every tool listed is sent with every turn, which is why there are only eight. The
last three are for recorded sounds, when a request asks for them. `edit_song` changes the song and its score without rewriting them, so a model needs neither
an exact copy of the old text nor a script. `/song` first
looks on this computer with `find_sounds`, in Valis's `audio/` and the `samples/`
of earlier songs, and takes a file only if it matches well and its licence is
known. That needs Valis's models (`scripts/shot/fetch-models.sh` there). What it does not
find it gets from Freesound, which needs `FREESOUND_API_KEY` in the `.env` of
Valis. `/song-check` can also read the
other two hosts, each through its own server, with one tool from each:
`song_check` from [Jiggy](https://github.com/danja/jiggy)'s bridge, once the
token it prints is pasted into the page, and `check_song` from reaper-mcp. All three run the same
check, so their figures mean the same.

Type `/turns 60` before `/song`: peasant stops a task at 25 unless told otherwise,
and runs have taken from 14 turns to 49. If it does stop, raise the limit and
type `continue`; the conversation is kept. The shortest sent 157,000 tokens and the
longest 1.36 million, so use a local model. `/song-check` took 3 turns and 12,562
tokens, and `/song-revise` 10 turns and 74,917.

`/lyrics` needs no other tools. It writes the words as part of the song's score, where Valis checks that each line has one syllable for
each note, and the voice is a part of the song like any other. The mix with the guide is called `guide`; after it the voice is set to silent, so
later mixes are without it. The voice is Gecko, from [Geckospeach](https://github.com/danbri/glitchcan-minigam) by
[Dan Brickley](https://danbri.org), and needs a Valis of 2 January 2027 or later, built with `./build.sh`.
The form of the words is in
[Valis's documentation](https://github.com/danja/valis/blob/main/docs/songs.md#words). It was tried once on the local model, for two
verses and a chorus: 28 turns and 464,263 tokens in ([worklog](entries/2027-01-02_claude_light-the-fire.md)).

`/song`, `/song-revise` and `/lyrics` end by making an MP3 of their last mix with [ffmpeg](https://ffmpeg.org), beside the WAV that Valis writes. Without ffmpeg they say so and
leave only the WAV.

Peasant waits 120 seconds for an MCP tool. `build_song` starts no render after a
minute, says that it is unfinished, and goes on from there when called again.

When a request names a style, `/song` starts from Valis's own patterns for it
(`scripts/song/styles/` there) and does not make up a beat. After the first build it goes
through the request a sentence at a time and says which line of the score does
each thing, because a model that sets its own promises can keep them all and
still leave out part of what was asked.

The balance of a mix is not left to the model either. `mix_song` replies with thirteen figures, such as the share of
the power between 120 and 400 Hz. The model chooses at most one aim from a short list (`less-mud`, `brighter`) and
which parts may move, and `tune_mix` tries the levels, compares them at one loudness, and reports the best or says that
nothing was better. The model writes those values in the song and mixes the next version. The split was suggested by
the author of [Stainless REAPER MCP](https://github.com/stan220/stainless-reaper-mcp), and both tools need a Valis of
30 December 2026 or later. The [Valis documentation](https://github.com/danja/valis/blob/main/docs/measuring.md#tuning-towards-a-figure)
lists the aims.

The check measures; it does not listen. A song that passes it still needs ears.

## Worked example: instruments

`/instrument <what it should sound like>` has Valis's tools make a playable MIDI
instrument as a circuit. It fetches public domain recordings of the real thing from Freesound,
chooses the synthesis to suit how the sound moves, writes the circuit, and compares
renders of it with the recordings. A sound that holds a pitch or rings gets a physical
model. One that moves many times a second, such as birdsong, is traced: `trace_sound`
follows the partials and noise of a recording, and the circuit makes them again
from sines and noise. The recordings are never played.

`/instrument-revise <instrument.ttl> <what to change>` makes one change to a finished one. It keeps a copy
of the instrument first, renders the same notes before and after, and reports what moved.

Run `./install.sh` to install the two commands, `instrument.md` and `instrument-revise.md` in `examples/commands/`,
and start a Valis that has `trace_sound` (27 December 2026 or later). In the folder to work in, put this in
`.peasant/mcp.json` and run `peasant mcp` once to approve it:

```json
{ "mcpServers": {
    "valis": {
      "url": "http://localhost:7676/mcp",
      "tools": ["load_file", "lint", "get_diagnostics", "describe_element",
                "render", "measure", "compare", "sounds_like", "listen",
                "play_keys", "check_stability", "fit_params", "freesound_search",
                "freesound_download", "trace_sound", "fit_modes"]
    }
} }
```

That is a different list from the one for songs, and every tool listed is sent with every turn, so
use a folder for each. The recordings need `FREESOUND_API_KEY` in the `.env` of Valis, and
`sounds_like` and `listen` need its models (`scripts/shot/fetch-models.sh` there).

```
/turns 120
/instrument a midi instrument that makes a very realistic rendition of the calls of an Australian magpie
```

The result is a folder, `instruments/<name>/`:

| File | What it is |
|---|---|
| `<name>.ttl` | the circuit, which is the instrument |
| `<name>.partials` | the traces, if it was traced: text, 2.5 MB for eight calls |
| `reference/` | the recordings, each with a `.json` that gives its author and licence |
| `renders/` | test notes and `demo.wav` |

It loads the circuit into the running Valis, replacing what was open there. Valis looks for the
traces beside the circuit, so the folder can be moved, and the circuit opened from anywhere, as
long as the two stay together.

- **Cost.** The magpie took 40 turns, 1.16 million tokens in and nine and a half minutes. The handbell
  took 32 turns and 0.89 million, and a small revision of it 18 turns and 0.23 million. Use a local model.
- **What it checks.** The report compares the renders with the recordings, and
  `sounds_like` picks the best of 21 descriptions. Background noise sways it, and it cannot name a
  note under half a second. It measures and does not listen, so play the demo.
- **What has been tried.** A magpie, which is traced, a handbell, which is a bank of modes fitted
  from a recording, and an organ pipe, which is a physical model.
  The pipe took 51 turns, and two revisions of 33 and 34.

### Audio effects

`/effect <what it should do>` makes an effect, and `/effect <effect.ttl> <what to change>` changes one,
keeping a copy as `before-1.ttl`. It needs no recording. `test_effect` in Valis sends a click, noise,
tones and silence through the circuit and answers in about a second with the time, level and brightness of
each echo, the response, how far a delay wavers, gain and distortion by level, and what each knob does.
The command turns the request into numbers first, and the report sets each beside what was measured.

Copy `effect.md` too, and use the list of tools above with `test_effect` and `tune_circuit` in it. For effects alone, these
are enough: `load_file`, `lint`, `get_diagnostics`, `describe_element`, `test_effect`, `tune_circuit`, `check_stability`.
`tune_circuit` finds the knob settings that meet the targets, up to 16 tries in one call, where the model used to guess at them one test at a time.

A tape echo took 33 turns, and two changes to it 34 and 20, with 0.8, 0.6 and 0.3 million tokens in. A bass compressor took 60 and 2 million, and wrote no report.
After the command was reworded, a drum bus compressor took 14 turns and 0.12 million, and a stereo chorus 32 and 0.75 million. Type `/turns 60` first. How they got there is in
[the worklog](entries/2026-12-27_claude_effect-command.md), and all four are in the `circuits` folder of Valis.

How the instruments got there, in three runs, is in
[the worklog](entries/2026-12-27_claude_instrument-command.md). The magpie itself is
`circuits/australian-magpie.ttl` in Valis.

## Worked example: codebase-memory-mcp

This machine already runs `codebase-memory-mcp` under Claude Code. Translating
that configuration is the shortest way to show how the two line up.

**As Claude Code has it**, in `~/.claude.json` at the top level, which is its
global scope:

```json
"mcpServers": { "codebase-memory-mcp": { "command": "/home/danny/.local/bin/codebase-memory-mcp", "args": [] } }
```

**The peasant equivalent**, in `~/.config/peasant/mcp.json`:

```json
{ "mcpServers": {
    "codebase-memory": {
      "command": "/home/danny/.local/bin/codebase-memory-mcp",
      "args": [],
      "alwaysAllow": [
        "search_graph", "query_graph", "trace_path", "get_code_snippet",
        "get_architecture", "get_graph_schema", "search_code",
        "list_projects", "index_status", "check_index_coverage"
      ]
    }
} }
```

Verified: peasant connects and enumerates all fifteen tools.

```
$ peasant mcp
codebase-memory codebase-memory-mcp 0.10.8 · 15 tools
  index_repository (asks first)
  search_graph (alwaysAllow)
  ...
```

**Why the `alwaysAllow` list.** This server declares
`annotations.readOnlyHint` on **one of its fifteen tools**. Everything peasant
is not told is read-only is treated as mutating, so without that list it would
prompt before every graph query — correct, and unusable. Naming them is a
deliberate act by whoever set the server up, which is the right place for the
decision. `index_repository` and `delete_project` are left off, because they do
change something.

### Translating any Claude Code server

| Claude Code | peasant |
|---|---|
| `~/.claude.json`, top level | `~/.config/peasant/mcp.json` |
| `~/.claude.json`, under `projects.<path>.mcpServers` | `.peasant/mcp.json` in that project |
| `.mcp.json` in a project | `.peasant/mcp.json` |
| `"type": "http"` | omit it — `url` means HTTP, `command` means stdio |
| `"type": "stdio"` | omit it |

The `type` field is ignored rather than rejected, so a block copies across
unchanged. Two HTTP servers configured here translate the same way:

```json
{ "mcpServers": {
    "campione":        { "url": "http://localhost:7220/mcp" },
    "plugin-universe": { "url": "https://mcp.plugin-universe.com/mcp" }
} }
```

`http://localhost` is allowed because loopback never leaves the machine;
anything else must be `https`.

### A caveat that is this project's whole subject

`codebase-memory-mcp` is a **293 MB statically linked prebuilt binary**.
Disassembling it finds AVX-512 (`vmovdqu64`, `vptestmb`), AVX (`vzeroupper`),
FMA (`vfmaddsd`), SSE4.2 (`pcmpistri`) and SSSE3 (`palignr`) — **none of which
the Athlon II has**.

That does not mean it crashes there. A binary containing AVX-512 must be doing
runtime dispatch, or it would fail on nearly every CPU in existence, and one of
the counts is reassuring on its own: `tzcnt` decodes as `bsf` on a CPU without
BMI1, so those 1,254 occurrences are harmless. But `pcmpistri` and `palignr` in
an unguarded path would be fatal, and nothing here can tell from the outside.

**So test it before relying on it**, on the target and not on a development
machine:

```sh
codebase-memory-mcp --version || echo "exit $?"    # SIGILL shows as exit 132
```

If it dies there, that is the same failure peasant exists to avoid, arriving
through a server rather than through the harness — and the answer is the same
one: peasant runs fine, and the server does not. An MCP server is somebody
else's build, and peasant's rule against shipping binaries cannot extend to
binaries it merely talks to.

## How a server's tools become peasant's

Nothing downstream can tell the difference: the agent loop, the permission
policy and the token estimator all see a `Tool` and treat it as they treat
`read` or `bash`.

- **Names are sanitised** to `mcp_<server>_<tool>`, because tool names here must
  be lower snake case and MCP servers use dashes, dots and capitals freely. The
  server's own name is kept for the actual call. Two servers whose tools
  sanitise to the same name are kept apart with a suffix — a silent overwrite
  means calls going to the wrong server, which is hard to notice and annoying to
  diagnose.
- **The schema is passed through as the server gave it.** The server knows what
  it accepts, so it is not rewritten, and it is validated loosely: strict
  validation would refuse a perfectly good schema for using a keyword peasant's
  small subset does not implement.
- **Anything not declared read-only is treated as mutating.** MCP makes
  `annotations.readOnlyHint` optional, so its absence is read as "this might
  change something" and the permission prompt applies. The cost of being wrong
  that way is an extra prompt; the other way it is a server deleting something
  unasked.

  In practice most servers declare it on nothing — `codebase-memory-mcp` on one
  tool of fifteen — so a server's block may list `alwaysAllow` with the server's
  own tool names, or `"*"` for all of them. That is a deliberate decision by
  whoever configured the server, and the tool is still honestly described as
  mutating; it simply does not prompt.
- **Otherwise the prompt asks from the broad end down**, one key each:

  ```
  allow every MCP tool, from every server, in this workspace from now on? [y]es / [n]o
  allow every tool from valis in this workspace from now on? [y]es / [n]o
  allow this call? [y]es / [n]o / [a]lways for mcp_valis_render_song
  ```

  A yes to either broad question allows the call and stops there. Both answers
  are recorded, a no as much as a yes, so neither question is put twice; so is
  `a` for the one tool. A one-off yes or no to the call is not. Enter does not
  answer a broad question — one habitual keypress must not grant every server —
  and Escape or Ctrl-C refuses the call without recording anything.

  The record is `~/.peasant/permissions.json` (or `$PEASANT_HOME/permissions.json`),
  **per workspace**: a server is known only by the name its configuration gives
  it, and a repository's `.peasant/mcp.json` can reuse a trusted name with a
  different command. `peasant mcp` shows what is recorded for the current
  directory. To be asked again, edit or delete the file.
- **A tool's own failure is a result, not an error.** MCP reports it in the
  result rather than as a protocol error, which is right — the call succeeded,
  the tool did not — and the model can usually work around one.

## What the transports have to get right

**stdio.** Newline-delimited JSON-RPC on stdin and stdout. The server's stderr
is captured but never mixed into the protocol stream: many servers log there,
and a log line parsed as a message is a confusing way to fail.

**Streamable HTTP.** Every message is a POST, and the reply is *either* a single
JSON object *or* an SSE stream carrying one — the server chooses, by content
type, and a client that handles only one works against half the servers it
meets. The SSE half reuses `src/provider/SseParser.js`, written for streamed
completions: the framing problem is identical, down to a `data:` line splitting
mid-UTF-8. Both modes are tested.

Two further details that are easy to miss and produce puzzling failures:

- The server assigns a session on `initialize` via `mcp-session-id` and expects
  it echoed on everything after. Without it, a server that has just finished
  initialising answers "not initialised".
- The `notifications/initialized` notification is required, and servers enforce
  it. Skipping it leaves the handshake unfinished and everything after refused.

**`tools/list` is paginated**, and a server with many tools does paginate. A
client that reads the first page silently loses the rest.

## Security

- A remote server must be `https`, unless the host is loopback. Headers may
  carry a token and a token must not cross a network in plaintext — the same
  rule, and the same code, as a provider endpoint.
- An MCP server's tools go through the same permission policy as `bash`. It is
  somebody else's code running on your machine.
- A stdio server gets the parent environment plus whatever its own `env` block
  adds. Provider keys are removed first, so a server that needs one must name it.
- A server defined in a project's `.peasant/mcp.json` is not started until you
  approve it, because the file arrives with the repository. See
  [Servers a repository defines](#servers-a-repository-defines).
- A broken server does not stop peasant starting. They are other people's
  processes and other people's hosts; one being broken is a normal Tuesday.
