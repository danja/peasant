# Jiggy and REAPER

How peasant works with a [Jiggy](https://github.com/danja/jiggy) session, and how a
session becomes a [REAPER](https://www.reaper.fm/) project. The server block to
enable is in [`example.mcp.json`](../example.mcp.json).

## Working in Jiggy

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

## Exporting to REAPER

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

## Automation in REAPER

With [reaper-mcp](https://github.com/danja/reaper-mcp) configured as `reaper`, `mcp_reaper_batch_automation` accepts up to 512 points with
`track_index`, `position` in seconds and either `value_db` or `pan` per point.
A failed batch may have made partial changes.
