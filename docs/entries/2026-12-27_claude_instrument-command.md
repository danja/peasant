# An instrument command, and the tool it lacked

`/instrument` asks a model to build a playable instrument in Valis. It was given one request three times, in the user's
words: a MIDI instrument that makes "a very realistic rendition of the calls of an Australian magpie", with
whichever synthesis is best. The model was a local one, `glimmer`.

| Run | What it had | Result |
|---|---|---|
| 1 | Valis's elements and measuring tools | 82 turns, 2,341,808 tokens in. A glottal source through formants. After eight versions, heard as a magpie with a share of 0.000, and closest to maracas |
| 2 | `trace_sound` and `val:Partials`, and how to use them | 51 turns, 1,609,178 in. 15 calls. The six longest were heard as a magpie (0.99 to 1.00), eight less surely (0.25 to 0.94), and the shortest as a bell |
| 3 | the advice below | 40 turns, 1,163,227 in. Eight calls, every one heard as a magpie, 0.94 to 1.00 |

The shares are from a listening model that also has 20 wrong answers to choose from. They were taken again outside the run.

- **More rounds did not mend the wrong method.** Run 1 measured well, reported honestly, and changed its circuit seven times
  without getting nearer. A magpie's pitch moves many times a second and no element could follow it. The missing
  tool was the finding.
- **It tuned to the judge.** Run 2 raised brightness and noise because the score for one short note rose, which took
  the sound away from the recording. The same note scored low in the recording itself: a note under half a second is
  too short to name. The command now says to leave both at rest and to judge long calls.
- **A comment goes stale inside one run.** Run 3 traced again after writing the circuit, and the comment at the top still
  named the old keys. The command now asks for it at the end. That line has not been tried in a run.
- **Limits of the check.** One request, one run of each version, measured and not listened to.

## A sound that rings

The second request was "a brass handbell of the kind a school rings, struck by its clapper, that can be played as a
tuned instrument". It should be a bank of modes fitted from a recording (`fit_modes`). Two runs were stopped by hand
because each showed something missing in Valis, which was mended before the next.

| Run | Where it got to | What was missing |
|---|---|---|
| 1 | stopped while trying to build a reciprocal out of linear parts | a low bell rings longer than a high one, and the bank could not say so. `val:FreeModalBank` now has a `size` |
| 2 | stopped after 19 turns, reading circuits to learn how a note tunes a bank | the example it was sent to played one pitch on every key. `free-bell.ttl` is now a tuned instrument with eight voices |
| 3 | finished, 98 turns, 3,049,036 in | keys heard as "a bell", but four semitones flat, and uneven from key to key |
| 4 | finished, 32 turns, 885,765 in | nothing: in tune, and every key tried at full velocity is heard as "a bell", 0.86 to 1.00 |

- **Point at a pattern that is the whole answer.** Run 3 copied the example with `cp` and changed its numbers.
- **A figure without its usual range sends a model hunting.** `fit_modes` gave 6 to 10 dB and run 1 fitted six times
  looking for better. That is as near as it comes to a real bell, and the tool now says so.
- **Dead numbers cost rounds.** Run 3 made three changes that altered nothing, two of them to values that a knob
  replaced. It saw that the files were identical and worked out why. Valis's `lint` now warns of such a value.
- **One call for a whole keyboard.** More than half of the calls in the first try at `/instrument-revise` played one
  key each (58 of 109). Valis's `play_keys` plays them all, answers with a table, and says what the rows
  show together. Its first use found that run 3's bell was out of tune, which 98 turns had not.
- **Three tries at one figure is a sign.** Asked to make that bell's keys equally loud, two runs of `/instrument-revise`
  tried level, filter, ring time and size. The cause was the noise burst that struck it, whose spectrum has holes.
  Valis now has `val:Mallet`, and the pattern uses it.
- **`/instrument-revise` on run 4's bell**, "make it ring about twice as long": 18 turns, 229,086 in, one change. The
  ring went from 238 to 461 ms, and the pitch and the peak stayed.
- **Give full paths to a server.** A relative download folder was made in Valis's own folder, not the workspace.

## A sound that holds its pitch

The third request was "a wooden organ pipe, one flue stop of a small church organ, with the soft chiff of air at the
start of each note, that can play chords". It should be a physical model, and the command chose `val:Flute`.

| Run | Turns | Tokens in | Result |
|---|---|---|---|
| `/instrument` | 51 | 1,386,031 | in tune and playable in chords, but the lowest octave was dead and neighbouring keys were up to 6.1 LU apart |
| `/instrument-revise`, even keys | 33 | 987,813 | keys 36 to 84, 0.7 LU between neighbours |
| `/instrument-revise`, the start of a note | 34 | 944,916 | the chiff 12 dB below the tone in place of 24, full level by 0.2 s |

- **It found a fault in Valis and worked round it.** The flute model could not play its lowest octave. The run tried the
  damping three times and then wrote a shorter range in the comment. The model was mended before the revision.
- **A reverb makes held keys uneven.** At a mix of 0.18 single keys stood out by 6 LU. `play_keys` now names neighbours that differ and
  says where to look, and the revision went straight there.
- **It does not check what the request asks for by name.** The chiff was there and could hardly be heard. It was put right
  only when asked for by figure. The command now has each thing the request names checked with a number.
- **`sounds_like` is weak on one held note.** It gave a single pipe 0.01 to 0.27 as "a pipe organ"; `listen`, with two other
  sentences, gave the same file 0.95.
