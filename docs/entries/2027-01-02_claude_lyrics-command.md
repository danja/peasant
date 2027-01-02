# Claude : Words for a finished song

2 January 2027. A new command, `/lyrics <song.ttl> <what it is about>`, in `examples/commands/`. It writes words and a tune for a song made with `/song`
and has Valis sing them, so that a singer can hear how the words sit on the tune. It is a guide and not a finished vocal.

## How it works

The singing is in Valis, not here. A part with `val:singer "gecko"` is sung, and `val:words` puts a line of words on a pattern. Valis refuses a
line whose syllables do not match its notes and a word split wrongly, and names both. So the model
writes words and the counting is checked by code.

The command builds the song first, adds the voice, builds until Valis accepts the words, mixes a version called `guide`, then silences the voice so that
later mixes are without it. It also writes a lyric sheet. It uses `build_song` and `mix_song`, which `/song` already needs.

The voice is Gecko, from [Geckospeach](https://github.com/danbri/glitchcan-minigam) by [Dan Brickley](https://danbri.org), which Valis builds from a
checkout of [Downspout](https://github.com/danja/downspout). Credit him where a recording of it is published.

## Tried, without a model

| What | Result |
|---|---|
| The command's own example | accepted: 11 notes and 11 syllables in each line. Its F sharp was reported as a clash, since the song was in A minor |
| A line one syllable short | refused, with the line and both counts |
| An invented word | accepted, with a warning that gives the sounds the voice guessed |
| The steps by hand on Valis's starter song: words, build, `guide` mix, voice silenced, next mix | voice in the first mix and not in the second |

The command has not been run with a model. All of this was measured and nobody has listened to it.
