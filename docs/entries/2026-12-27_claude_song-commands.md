# Claude : writing songs through Valis

Three commands in `examples/commands/`: `/song`, `/song-check` and `/song-revise`.
They use six tools of the Valis MCP server, described in
[docs/mcp.md](../mcp.md#worked-example-songs).

## Tried once each, on the local model

The commands were expanded and given to `peasant run`, in a scratch folder.

| Command | Turns | Tokens in | Tokens out | Result |
|---|---|---|---|---|
| `/song`, a slow folk tune for guitar and flute | 49 | 1,358,890 | 25,639 | 28 bars, stems sound, one hint found and answered, `v1` mixed |
| `/song-check` | 3 | 12,562 | 1,378 | Figures as the tool gave them, one change suggested |
| `/song-revise`, "make the chorus feel busier than the verse" | 12 | 99,811 | 2,526 | Chorus 1.5 to 2.0 attacks a beat, `v2` mixed, `v1` untouched |

The final stems and mix were checked again with `valis-song`, outside peasant.
Nobody had listened to the song when this was written.

## What it showed

- **25 turns is too few for `/song`.** The run was given 60.
- **A false alarm is expensive.** Valis called a correct flute part silent, and
  the model spent many turns reading MIDI bytes before working round it. Valis was
  at fault and is fixed, so another run should be shorter. That was not measured.
- **Start from something that plays.** The command copies a small song that ships
  with Valis, and the model edits it.
- **`peasant run` does not expand slash commands.** They work in a session only.
- `/song-check` on Jiggy and on REAPER was not tried.
