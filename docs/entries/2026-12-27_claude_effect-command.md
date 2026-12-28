# Making audio effects with Valis

27 December 2026. The question was how well Peasant does with effects, as against instruments. `/instrument` compares
renders with recordings. An effect has nothing to be compared with: what matters is what it does to a sound.

## Test signals in place of music

The first attempt gave it a guitar clip. The clip I cut was silent, and with a good one the agent would still have had
to tell the effect from the playing. The user asked for targeted signal generators instead. Valis now has
`test_effect`, which sends a click, steady noise, tones at five levels and silence through the circuit. It answers in about a quarter of
a second, and in about one second with every knob tried at both ends.

## Runs

All on the one local model.

| Run | Turns | Tokens in | Result |
|---|---|---|---|
| tape echo, a plain request and no command | 33 | 798,156 | right in time, darkening and count; dry sound 4.4 dB down and called "just the mix level"; 22 cents of wavering for "slightly" |
| `/effect`, the dry sound and the wavering put right | 34 | 583,270 | dry 0 dB at every mix, 4.3 cents, every target met; repeats turned down to about -20 dB by a bad rule of the command |
| `/effect`, louder repeats after the rule was mended | 20 | 311,715 | first repeat at -9.0 dB for the 9 asked, the rest held |
| `/effect`, a bass compressor | 60 | 1,982,131 | right in slope, threshold and times at the first test; then most of its turns on treble lost in `val:Tanh`, which it traced and cured; no turns left for the report |
| `/effect`, a drum bus compressor (28 December) | 14 | 123,927 | every target met, and a full report |
| `/effect`, a slow stereo chorus (28 December) | 60 | 1,970,838 | no report; it lengthened the delay to 80 and 130 ms to be rid of the beating that makes a chorus |
| the same request, after the command said what a chorus measures | 32 | 750,814 | every target met: 10.8 ms, 8.3 cents, width -9.6 dB, 63 Hz down 0.7 dB; a full report |

The figures of the drum bus compressor and of the second chorus were taken again outside the runs, and agreed. Nobody has listened to either.

## What was learned

- **Give the agent numbers to aim at before it starts.** With the same tool, the plain request explained a miss away.
  The command makes it write each word of the request as a figure first, and then the miss was the first thing it saw.
- **The yardstick has to use the words as people do.** `attackMs` was first the time to settle within a decibel, 28 ms for
  an attack of 10. The agent would have tuned the compressor to the wrong figure. It is now the time for 63% of the change.
- **A rule with a number is obeyed.** "No peak over 0 dBFS" with a test tone at -3 made it turn the echoes down until they
  could hardly be heard.
- **An odd figure is worth following.** It noticed a knob at 0.586 where the file said 0.5, and explained it away. Valis was
  keeping the old knob after an edit, for everyone.
- **It can find a fault by itself.** The compressor lost 22 dB at 16 kHz. It took the circuit apart until one element was left,
  the soft clipper, whose default anti-aliasing dulls every sound. It also read a lot of source on the way, and one theory it drew
  from it was wrong. The command now sends it to the small test circuit first, and says not to read the source.
- **Patterns save more than instructions do.** Both compressor runs hunted through many circuits for how one knob turns two gains
  opposite ways. `circuits/bass-compressor.ttl` and `circuits/tape-echo.ttl` in Valis are there to be copied.
- **What an effect is can look like a fault.** A chorus beats against the dry sound, so a steady tone moves by 5 to 12 dB. With nothing to
  say so, the agent spent a run mending it. The command now gives the figures of a plain chorus and of "wide", measured on
  circuits made for the purpose.
- **A limit on tries has to count the probes.** The failed chorus wrote ten small test circuits, none of which it took for a try. A probe
  now counts, and after the eighth try it must report what is missed.
- **`lv2:default` on a knob does nothing.** Valis plays the value on the element. The second chorus lost several turns to this, and the
  command now says so. That line has not been tried in a run.
