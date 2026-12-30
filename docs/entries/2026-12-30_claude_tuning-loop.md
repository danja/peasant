# Claude : Tuning moved out of the model

30 December 2026. The author of [Stainless REAPER MCP](https://github.com/stan220/stainless-reaper-mcp) (stan220) commented
on Peasant's habit of wandering in edge cases ([the comment](../stan220.md)). The advice: give the model a dozen figures and
not a spectrum, match loudness before comparing, and let a plain numeric loop find the settings while the model chooses the aim.

## What was done

The loop is in Valis, which already renders and measures. No code of Stainless was copied.

| Tool | What it does |
|---|---|
| `measure` with `brief`, and `mix_song` | thirteen figures: loudness, five bands as shares, brightness, dynamics, stereo |
| `compare` | also the distance with the loudness matched, and the change of each figure |
| `tune_mix` | turns one to three knobs of a mix toward one aim, such as `less-mud` |
| `tune_circuit` | the same for the knobs of an instrument or effect, toward an aim or toward figures such as `firstEchoMs` 300 |

Neither tuner writes anything. In Peasant only commands and documents changed: `/song` and `/song-revise` choose at most one aim and
write the values that come back, and `/effect` hands missed targets to `tune_circuit`.

## Tried, without a model

| Circuit or song | Asked | Result |
|---|---|---|
| tape echo | first echo at -10 dB and 300 ms | -10.2 dB and 301.5 ms, 4 tries, 0.6 s |
| stereo chorus | 6 cents, width -7 dB | 5.9 cents, -7.1 dB, 4 tries |
| bass compressor | attack 20 ms, release 120 ms | 19.5 and 123.5 ms, 5 tries |
| Klon | 5% distortion at no change of gain | 4.9%, 0.0 dB, 8 tries |
| split reverb | decay of 1.2 s | 1.19 s, 5 tries |
| tape echo | 12 cents of wavering, where its knob gives 7 at most | "no better", and names the peak level as what refused the nearest setting |
| Toccata mix, 158 s | `brighter`, by the levels of three parts | centroid 573 to 686 Hz, 5 tries, 13 s; the mix then made had the same figure |

In the Toccata the harp came up by 3.9 dB, which is a musical change as well as a brighter one. Someone has to listen.

## Found on the way

- The spectrum in `measure` read about 64 frames of a file of any length. One sparse stem read 2,439 Hz for 5,242.
- `tune_circuit` at first held every knob to 1000, which would have shut out most filter cutoffs. A test caught it. `check_stability` has the same limit, and still has it.
- A target very far away gave the search no slope to follow. A test caught that too.

## Not done

The same request to the model with the old command and the new. The model server was not running, so there are no figures for turns or tokens saved.
The limits in `/song` for choosing an aim (such as `lowMidDb` above -3.5) come from the newest mixes of only seven songs.
