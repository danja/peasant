# Claude : Changing a song without Python

2 January 2027. Danny noticed that Peasant with Glimmer used Python to edit songs, although they are RDF Turtle, and asked whether the RDF API of
[factoidal-core](https://github.com/danbri/factoidal-core) could help, inside Peasant or as an MCP service.

## Why not Factoidal itself

Factoidal 0.42.0 was tried on a copy of the Toccata's `score.ttl`. It read the file, made two typical changes with SPARQL and located errors by line and column. Writing the file
back was the trouble: every comment went, 272 lines became 962, and the lanes of each pattern became 128 separate blocks. A score edited that way is hard to read for a person or a model.
It is also a 34 MB package built on WebAssembly, which Peasant's rules exclude.

Factoidal did serve as the independent check below.

## What was done

Valis has a new MCP tool, `edit_song`, and `valis-song edit` does the same from a shell. It changes the text of the song and its score where the change is, and leaves the rest alone:

- `put` adds whole Turtle statements or replaces them, `set` changes some properties or one lane, `remove` takes a thing out;
- the lists such as `val:hasPlay` follow by themselves;
- all the edits are made or none, and none if the song would then be broken.

It takes Turtle and not a JSON form of it, because the model has just read Turtle and can copy the form. In Peasant only `/song`, `/song-revise`, `/lyrics` and the documents changed.

## Tried

| What | Result |
|---|---|
| Tempo, a play and a lane changed in copies of 19 real songs, with Factoidal listing the triples that changed | 16: only what was asked, one line for each edit. 3 were refused, because a pattern had several lanes for one key. An edit can now name one of them (`42#2`) |
| Glimmer, a plain request with five changes to the Toccata, with `edit_song` | right; 11 turns, 159,247 tokens in, 112 s |
| The same request without it | right, with `edit`; 17 turns, 299,711 tokens in, 190 s |
| Glimmer, `/song-revise` for a new descending pattern of 32 notes | one edit, accepted at once; built, compared and mixed in 13 turns; five promises kept |

That is one run of each, so it shows that the tool works and not how much it saves. No run used Python on a Turtle file, the one without the tool included. The scale in the last run had
two notes outside the key, E flat in D minor, and nothing warned of it: Valis looks for held notes that clash, and these were short.

The tool's description costs about 1,000 tokens in every turn, by Glimmer's count. That matters on a provider with 8,000 tokens a minute.

`/song` and `/lyrics` have not been run with the new wording. Nobody has listened to the new mix.
