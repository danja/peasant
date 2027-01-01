# Claude : The session in a browser

1 January 2027. Danny asked for chat sessions from a browser on the LAN, with peasant still working on the local machine.
Peasant had no HTTP server of its own to extend: the only one was the loopback studio in `src/jiggy/studio.js`.

## What was done

`peasant serve` runs the same `session()` as the terminal. Three things are swapped, and nothing else knows:

| In the terminal | In the browser |
|---|---|
| `Terminal` writes to stdout | `WebTerminal` writes to a `Channel`, which every browser reads |
| `Repl` reads lines | `Front.start()` takes them from a request |
| `Prompt` reads a key | `Prompt` is given `choose`, which puts up buttons |

So every slash command, the diffs, the permission ladder, compaction and the saved sessions came without being written again.
The browser gets styled text and not events to render, because two renderers would need a test comparing them.

## Decisions

- **One live session per server.** Two agents changing the same files at once should not be a side effect of opening a second tab.
- **Opening a session starts again from `session()`**, connecting to providers and MCP servers afresh. It costs a few seconds and
  means that `/allow` ends with the session it was given in.
- **The token goes in a header, not a cookie.** A cookie is sent by requests other sites cause, and is shared by every port on the host.
- **It listens on the network by default.** It first needed `--host=0.0.0.0`, which Danny said he would never remember. The token
  is the protection either way, and `--host=127.0.0.1` keeps it to one machine.
- **`--host` is a flag only.** A project's `.env` arrives with a clone.
- **No TLS.** It would need certificates that a phone accepts. `docs/serve.md` gives Tailscale and SSH instead.

## Found on the way

Questions can follow each other with the buttons in the same place, so a double tap could approve a change nobody had read. Each
question has an id, which stops a late answer from another browser but not this. New buttons now do nothing for 0.7 seconds.

## Checked

Eleven tests in `tests/unit/web.test.js`, most of them running the real command against the fake provider. The page was driven in
headless Firefox on the LAN address: signing in by link, approving a write, stopping a task, a new session, resuming the old one.
Not tried: a real phone, and a real model.
