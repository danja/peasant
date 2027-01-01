# The session in a browser

`peasant serve` runs the interactive session on one machine and shows it in a browser
on another. Files, commands, models and keys all stay on the machine running peasant.

```sh
cd ~/some/repository
peasant serve
```

It prints an address for each network the machine is on, with the access token in it.
Open one in a browser, or open it without the `#token=...` part and type the token in.
The browser remembers the token, so next time the plain address is enough.

| Option | Meaning |
|---|---|
| `--host=ADDRESS` | Where to listen. Without it, every network the machine is on. `127.0.0.1` keeps it to this machine |
| `--port=NUMBER` | 4180 unless given |
| `--resume [id]` | Start with an earlier session, as `peasant --resume` does |
| `--mcp=...`, `--allow-all` | As in an interactive session |

The host and port are flags and not settings in `.env`, so that a cloned repository
cannot undo a `--host` chosen to keep the network out.

## Using it

It is the same session as the terminal's, so `/help` and your own commands work, and
anything that changes something asks first. The answers are buttons. A question waits
until it is answered, whether or not a browser is connected.

- **Stop** interrupts the task and keeps the conversation, like Ctrl-C.
- **New** starts another session. **Sessions** lists the earlier ones from this
  repository, including those held in the terminal, and opens one.
- `/exit` ends the session and starts a new one. Ctrl-C where peasant is running stops
  the server.

Closing the browser does not stop a task. On return it shows the session so far, up to
`PEASANT_WEB_BACKLOG` characters.

There is one session at a time, and every connected browser sees it. For a second
repository, run a second `peasant serve` there with another `--port`. Do not open a
session in the browser while the same one is open in a terminal: both would write to
its record.

## What protects it

Whoever has the token can run commands as you, because they can answer the permission
questions. So:

- The token is random, about 99 bits. It is kept in `~/.peasant/web-token`, which only
  you can read. Delete the file and restart to sign every browser out.
- Without the token the server gives out its page, which contains nothing, and refuses
  everything else.
- **It is plain HTTP.** Anyone able to capture traffic on the network can read the token
  and the conversation. That may be acceptable on a home network. It is not on a shared
  one, and the port must never be forwarded from the internet.

Two ways to have the traffic encrypted:

- **Tailscale:** give `--host=` the machine's Tailscale address. Only your own tailnet
  can then connect.
- **SSH:** use `--host=127.0.0.1`, run `ssh -L 4180:127.0.0.1:4180 user@machine` from the
  other machine, and open `http://127.0.0.1:4180` there.
