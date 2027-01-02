# peasant

A terminal agent for language models, and a workbench for making instruments,
effects and music with [Valis](https://github.com/danja/valis) and
[Jiggy](https://github.com/danja/jiggy).

You describe a sound or a song. The model writes it, renders it, measures the
result against what you asked for, and revises it:

```
/instrument a brass handbell of the kind a school rings, that can be played as a tuned instrument
/effect a warm tape echo, about four repeats, each darker than the last
/song a slow folk tune for guitar and flute
```

It is also a general coding agent, with the usual tools to read, search, edit and
run things in a repository.

It began as a way to run such an agent on an **Athlon II**, a 2010 processor on
which the usual ones crash at startup. That still holds, and it is why peasant is
plain JavaScript on Node 22 or later with no dependencies at all.

## The projects it works with

| Project | What it is | What peasant does with it |
|---|---|---|
| [Valis](https://github.com/danja/valis) | A standalone app and DAW plugin that builds virtual analog instruments and effects from circuits described in RDF (Turtle) | Designs instruments and effects; writes, renders, checks and mixes songs |
| [Jiggy](https://github.com/danja/jiggy) | A digital audio workstation that runs in the browser ([open it](https://strandz.it/jiggy/)) | Edits and auditions a session, and exports it to REAPER |
| [reaper-mcp](https://github.com/danja/reaper-mcp) | An MCP server for the REAPER DAW | Checks the open project and writes automation |

Each is a separate program that peasant talks to over
[MCP](https://modelcontextprotocol.io/). Finished pieces made with Valis are in
[valis-artifacts](https://github.com/danja/valis-artifacts).

## Getting started

```sh
git clone https://github.com/danja/peasant && cd peasant
./install.sh
$EDITOR ~/.config/peasant/.env        # a local model, or a key; Groq and Mistral have free tiers

peasant doctor                        # what it found and what it will use
peasant                               # an interactive session
```

There is nothing to build or download: peasant runs from the checkout.
`install.sh` creates your `.env` if there is none, copies the commands in
`examples/commands/` to `~/.config/peasant/commands/`, and links the launcher into
`~/.local/bin`, unless `peasant` already runs this checkout.

**Run `./install.sh` again after a `git pull`**, since the copied commands do not
follow the checkout. It never touches an existing `.env`. A command that differs is
replaced, and your old copy is kept beside it, as `song.md.bak`. To keep a changed
command of your own, give it another name.

peasant works on the directory you start it in. Keep keys in
`~/.config/peasant/.env`, not in the project you are working on.

## Making instruments, effects and music

### Setting up

1. Build and start [Valis](https://github.com/danja/valis#building). The standalone
   app starts its MCP server by itself, on port 7676. The commands expect the
   checkout at `~/github/valis`, because they copy its patterns and starter files.
2. Run `./install.sh` in the Peasant checkout if you have not, or not since updating it.
   It installs the commands.

   **Missing `/song` in `/help`?** Peasant doesn't load `examples/commands/`
   automatically. Check that `song.md` is in the directory above or in
   `.peasant/commands/` in your working folder. If you set `PEASANT_HOME`,
   use `$PEASANT_HOME/commands/` for user commands. Otherwise, if you set
   `XDG_CONFIG_HOME`, use `$XDG_CONFIG_HOME/peasant/commands/`.
   Restart Peasant and check `/help` again.

3. In the folder you want to work in, create `.peasant/mcp.json`. This one is for songs:

   ```json
   { "mcpServers": {
       "valis": {
         "url": "http://localhost:7676/mcp",
         "tools": ["edit_song", "build_song", "check_song", "mix_song", "tune_mix", "find_sounds", "freesound_search", "freesound_download"]
       }
   } }
   ```

4. Run `peasant mcp` there once to approve the server, then `peasant`.

Instruments and effects need different tools, so give each kind of work its own
folder. The lists are in [docs/mcp.md](docs/mcp.md#worked-example-instruments).
Fetching recordings needs a `FREESOUND_API_KEY` in the `.env` of Valis, and
recognising sounds needs the [models Valis uses](https://github.com/danja/valis#the-neural-models).

### The commands

| Command | What it does |
|---|---|
| `/instrument <what it should sound like>` | Fetches recordings of the real thing, chooses a synthesis to suit, writes a playable MIDI instrument as a Valis circuit, and compares the two |
| `/instrument-revise <instrument.ttl> <change>` | Makes one change and reports what moved |
| `/effect <what it should do>` | Turns the request into figures, writes the effect, and tests it with clicks, noise, tones and silence |
| `/effect <effect.ttl> <change>` | Changes an effect, keeping a copy of the old one |
| `/song <what it should be like>` | Turns the request into promises that can be measured, then writes, renders, checks and mixes a song |
| `/song-revise <song.ttl> <change>` | Makes one change, compares before with after, and mixes the next version |
| `/lyrics <song.ttl> <what it is about>` | Writes words and a tune for a finished song, has a synthetic voice sing them as a guide for a singer, and mixes a version with it |
| `/song-check <song.ttl, jiggy or reaper>` | Reports loudness, sections and hints on a song file or an open project, and changes nothing |

Results so far include an
[Australian magpie](https://github.com/danja/valis/blob/main/circuits/australian-magpie.ttl)
traced from recordings, a handbell, an organ pipe, a tape echo and a bass compressor.

Before you start:

- **Allow more turns.** A task stops at 25 by default. Type `/turns 60` before a
  song and `/turns 120` before an instrument. If one stops early, raise the limit
  and type `continue`.
- **Use a local model.** The magpie took 40 turns and 1.16 million input tokens.
  Recorded `/song` runs range from 157,000 to 1.36 million. That is far beyond a
  free tier.
- **Listen to the result.** peasant measures sound and cannot hear it. A song or
  instrument that passes every check still needs ears.

### Jiggy and REAPER

Copy the `jiggy` block from [`example.mcp.json`](example.mcp.json) into
`~/.config/peasant/mcp.json`, and set `"disabled": false`. Then ask for a piece in
Jiggy in your own words. peasant connects to a running Jiggy bridge, or can open a
new studio from a local checkout, by default `~/github/jiggy`.

A saved session can become a REAPER project with no model and no server running:

```sh
peasant jiggy-export "Furnace Relay.zip" NewExport
```

What can be exported, and what to bounce first, is in [docs/jiggy.md](docs/jiggy.md).

## Using it as a coding agent

Start `peasant` in a repository and say what you want. The built-in tools are
`read`, `write`, `edit`, `ls`, `glob`, `grep` and `bash`.

```
peasant                  an interactive session
peasant --resume [id]    continue the last session here, or one by id
peasant ask <prompt>     one question, with no tools and no file access
peasant run <task|->     one task with tools, or read the task from stdin
peasant serve            the interactive session, in a browser on another machine
peasant sessions         list kept sessions
peasant mcp              configured MCP servers and their tools
peasant mcp-server [dir] serve peasant as a read-only subagent over MCP
peasant jiggy-export     convert a Jiggy session to a REAPER project
peasant providers        which providers are configured, and their budgets
peasant models           the models each provider offers
peasant doctor           check the runtime, configuration and cost per turn
```

In a session, `/help` lists the commands. `/rewind` takes the conversation back to
before the last task, but leaves changed files as they are. `/compact` shortens a
long conversation, and `/tokens` shows what it costs.

For scripts, `peasant run` has `--read-only`, `--json`, `--answer-only` and
`--timeout`. The events and exit codes are in [docs/scripting.md](docs/scripting.md).

**From another machine.** `peasant serve`, run in the repository,
prints an address to open in a browser on the same network. It is the same session,
with the same commands and permission questions, and the work still happens on the
machine running peasant. Read [docs/serve.md](docs/serve.md) first: the access token
lets its holder run commands as you.

**Project instructions.** A `PEASANT.md` in the repository, or else an `AGENTS.md`,
is added to the system prompt, up to 8,000 characters. It is resent on every turn,
so keep it short. `CLAUDE.md` is not read.

**Your own commands.** A markdown file in `.peasant/commands/` or
`~/.config/peasant/commands/` becomes a slash command: `review.md` is `/review`.
Its first `# ` line is the description, and `$ARGUMENTS` is what you typed after the
name. The music commands above are made this way. Two more in `examples/commands/`,
`/recall` and `/todo`, use [DIM](https://github.com/danja/dim), a personal
information manager.

**Other MCP servers.** Both stdio and Streamable HTTP work, for tools only.
Servers can connect when a request mentions them, offer only some of their tools,
or be kept to local models. See [docs/mcp.md](docs/mcp.md).

## Models

peasant works with local models through llama.cpp or Ollama, and with hosted ones
through Groq, Mistral, Google AI Studio, OpenRouter, Hugging Face and others. There
are seventeen provider profiles. Those five hosted ones have been verified against
the live service. `example.env` describes them all, including the paid ones, which
are never used unless you name them.

Providers are tried in the order of `PEASANT_PROVIDERS`. When one is rate limited
or failing, peasant moves on to the next. `PEASANT_ROTATE=off` keeps it to the first.

Free tiers can be small: Groq allowed 8,000 tokens a minute when measured. So peasant
truncates long tool results, compacts the conversation before a limit is reached, and
reads rate limits from response headers, never from a published figure.
`peasant doctor` shows what every turn costs before you have said anything. The
measurements are in [docs/providers.md](docs/providers.md).

## Permissions

The file tools are confined to the directory peasant was started in. Anything that
changes something asks first, unless you pass `--allow-all`. MCP tools that do not
declare themselves read-only count as changing something, and a server defined by a
repository does not start until you approve it.

`bash` is not confined. It can reach anything you can, so the permission prompt is
the real control.

## Running on an old processor

The Athlon II is `x86-64-v1`: no SSSE3, no SSE4.1 or 4.2, no AVX. Agents shipped as
Bun-compiled binaries die there with `SIGILL`, because even Bun's baseline build
[needs SSE4.2](https://github.com/oven-sh/bun/issues/14745). Node does not: every
major version from 18 to 26 passed all fourteen checks on the target machine.

So peasant uses Node, has no runtime or development dependencies, and ships no native
code. `grep` uses ripgrep if you have it and JavaScript if you do not. Tests enforce
all of this.

```sh
node bin/probe-runtime.js     # check your own machine
```

This covers peasant itself. Valis, Jiggy and a local model are separate programs with
their own requirements. See [docs/runtime-baseline.md](docs/runtime-baseline.md).

## Development

```sh
npm test                                          # guard and unit tests, no network
npm run test:compat                               # the runtime checks
PEASANT_LIVE_PROVIDER=mistral npm run test:live   # one real provider, using its quota
```

The [documentation index](docs/index.md) lists everything. Start with the
[architecture](docs/architecture.md), the [house rules](CLAUDE.md) and the
[mistakes](MISTAKES.md) that shaped them. The [worklogs](docs/entries/) record how the
music commands were developed, including what did not work.

## Licence

MIT. See [LICENSE](LICENSE).
