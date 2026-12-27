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

## A longer piece, with recorded sounds

"Slow Gel" went from a sketch to three and a half minutes in three runs: `/song`
(28 turns, 715,755 tokens in), then `/song-revise` twice, the first (24 turns,
722,013 in) for the form and the second for one part.

- **The first draft was thin.** 90 seconds, with 8 bars of the dance music it was
  asked for. `/song` now sets a length when none is given.
- **The revisions needed detail.** Both briefs named sections, bars and patterns.
  The first described the hits in words, and the model reported off-beat hits that
  the score did not have. The second gave the steps.
- **A warning in a reply is easily missed.** The render reply said that the kit was
  clipped; the model noted it and went on. `check_stems` now refuses it.

## Promises, and a comparison from the tool

`/song` now turns the request into three to five figures before it writes a note
(`val:Promise` in the song file), and `check_song` says which are kept.
`/song-revise` saves a check, makes its change and has Valis list what moved.
Tried once each on the local model, in a scratch folder:

| Command | Turns | Tokens in | Result |
|---|---|---|---|
| `/song`, a minute and a half, drums sparse and off the beat at first | 33 | 689,636 | The first draft broke a promise, 0.83 attacks a beat where 0.3 was the most. Mended to 0.25 |
| `/song-revise`, the middle busier by one attack a beat and no louder | 29 | 367,590 | Both asks written as promises. The first try gave 0.25 more and was refused; the second gave 1.57 more, 0.3 LU quieter |

The promises and comparison in its reports were run again with `valis-song` and agreed.

- **A promise covers only what was promised.** The first request also asked for a
  steady beat and a busier middle. The model promised only a louder middle.
- **The reply had been too long to read.** For Slow Gel it was 8,362 characters,
  peasant keeps 8,000, and the hints came last. The commands now ask for `brief`,
  about 4,000, with promises and hints first.

## One tool for score, render and check

Valis's `build_song` plays the score, renders only what changed and checks the
song, in place of four tools. The same two requests again, one run each:

| Command | Four tools | `build_song` | `build_song`, and told not to look elsewhere |
|---|---|---|---|
| `/song` | 33 turns, 689,636 in | 35 turns, 938,481 in | 14 turns, 156,771 in |
| `/song-revise` | 29 turns, 367,590 in | not run | 10 turns, 74,917 in |

- **The tool alone saved nothing.** The model spent what it gained on reading the
  documents and the source of Valis and Jiggy. `/song` now names what can be
  measured and says that its text and the two starter files are enough.
- **One of those searches was the tool's fault.** The report listed the bass as
  playing in a section where only its last note rang. That is fixed in Jiggy.
- One run is one run. The last song is also the shortest, at 32 bars.

## Recorded sounds from this computer first

`/song` now asks Valis's `find_sounds` for each recorded sound before it goes to
Freesound. One run, for a minute of glass breaking, crickets, a drone and a
creaking door: 26 turns, 441,298 tokens in. It took four sounds from an earlier song by what
they sound like, and only the door from Freesound.

- **A match of 0.28 or more counts as found.** Over 72 files, sounds that were
  there scored 0.285 or more, with one exception, and the best match for twelve
  that were not was 0.228. The exception, "scraping metal", scored 0.063, which costs a
  search on Freesound and nothing worse.
- **A small model rewrote `~` as `/home/user`.** Four calls were refused before it
  looked up the real folder. The command now says to leave the `~` as it is. That
  line has not been tried in a run.

## Patterns by style, and comparing with the request

One request, "The Dial" (a radio dial at night, one tune on every station in a
different style), was given to `/song` three times.

| Run | What it had | Result |
|---|---|---|
| 1 | no patterns by style | 37 turns, 945,970 in, 10 min. Every promise kept; a tune of three notes, techno with no kick on beats 2 and 4, static between stations once |
| 2 | patterns by style, and the comparison inside step 5 | 45 turns, 1,237,004 in. Valis crashed (its fault, mended). The right beats, but the comparison was skipped and the opening tune emptied to keep a promise |
| 3 | the comparison as a step of its own that the report must hold | 59 turns, 1,867,694 in, 18 min. Static between all stations, the tune on another instrument at each, five moves, and "partial" written against the one thing it could not do |

Run 1 needed two `/song-revise` runs of 17 and 24 minutes to get as far as run 3.
One more run was stopped at its start, because it had no Valis to talk to.

- **A model copies the example it is given.** Runs 1 and 2 both promised "attacksPerBeat
  at most 0.3" for the opening. That was the example in the command. The example now
  says what it is for, and warns against copying it.
- **A step is done when its result is asked for.** The same comparison was skipped as
  part of a step and done as a step whose lines must be in the report.
- **It does not hear a wrong note.** Run 3 put a B natural over a B flat chord. Valis's
  `build_song` now warns of that.
- One run each, on one request, measured and not listened to.
