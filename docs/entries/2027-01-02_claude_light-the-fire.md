# Claude : A whole song, words included

2 January 2027. Danny asked for a new song made with Peasant, Valis and Glimmer, `/lyrics` included: "Light the Fire", upbeat, for dancing on a cold winter's day. It is the first
`/song` with `edit_song`, and the first `/lyrics` with a model in a recorded run. The commands were expanded and given to `peasant run` in a scratch folder, and the
finished song copied to `valis-artifacts/artifacts/light-the-fire/`.

| Run | Turns | Tokens in | Time | Result |
|---|---|---|---|---|
| `/song` | 16 | 313,221 | 7 min 39 s | house at 116 bpm, 80 bars, five promises kept |
| `/song-revise`, five changes | 12 | 210,369 | 4 min 19 s | 909 kit, 122 bpm, longer verses, fills, bells. 96 bars, 3 min 9 s |
| `/lyrics` | 28 | 464,263 | 7 min 38 s | two verses and a chorus, sung, with a lyric sheet |
| `/song-revise`, the sung chorus | 18 | 329,444 | 8 min 39 s | a new tune and new words, accepted by the first build |

No run used Python or any other script on the Turtle, apart from the one `sed` that `/song` asks for.

## What it showed

- **The model fits words to notes by trial.** In `/lyrics`, 7 of 12 different lines were wrong by a syllable and 9 builds were refused, because Valis names one line at a time. When the brief for the new
  chorus gave the rhythm bar by bar and told it to count first, all four lines fitted at once.
- **Trimming to fit spoils the English.** "Warm and happy all the night" became "warm and happy the night".
- **One note on every beat is legal and dull.** The first chorus put "the" on a strong beat. `/lyrics` asks for strong syllables on beats, and with a note on each beat that says nothing. Its text
  could ask for the title to start on the first beat of a bar, with a rest after it.
- **The listening check can lead to a worse song.** It doubted that a 909 was "a drum kit", so the model changed to a kit with no rim sound, and 120 notes went silent with no warning.
- **Both first edits were refused** for setting a list that `edit_song` keeps itself.

Afterwards `/song` and `/lyrics` were given a last step that makes an MP3 of the mix with ffmpeg. Glimmer was given that step alone, once for each command, and did both. A whole run
with it has not been made, and `/song-revise` does not have it.

The Valis parts of this are in its `TODO.md`. All of the above was measured.

**Heard, the same day.** Danny listened: the result is very good, and the choice of instruments is rather tame. Bolder sounds would make it more interesting. The cause is in the system more than
in the model. `/song` copies a starter with five instruments (drum machine, dub bass, strings, electric piano, harp), and the song kept four of them. The fifteen styles between them name four
basses and six chord instruments, all polite, and no lead. The command also lists 23 instruments that work, grouped by use, with almost nothing about their character, and leaves out the fuzz lead, the Prophet and the Moog.

## The bolder version

`/song` and `/song-revise` now choose from a line in each Valis circuit that says what it suits, whether it is bold, its keys and its character. `build_song` gives a hint when a song keeps the
starter's own sounds. Glimmer then had one `/song-revise` request: bolder instruments, and no other change.

| Turns | Tokens in | Time | Result |
|---|---|---|---|
| 25 | 543,606 | 4 min 51 s | harp to hoover, dub bass to Moog Source, electric piano to Prophet-5, strings to Emulator choir, each opening up over the song |

`score.ttl` is byte for byte the same, and all five promises are kept. The first `edit_song` was refused for a missing final dot, and the model dropped that edit and went on. About seven turns went on
finding out how `val:transpose` is used. The keys are now covered up to 60% of the time. It is in `valis-artifacts/artifacts/light-the-fire-bold/`, and nobody has listened to it yet.
