# write, check and mix a new song with Valis: /song <what it should be like>
Write a song with Valis from this request: $ARGUMENTS

Work in this order. Give every Valis tool the full path of the song file, starting with your workspace path.

1. Decide the title, tempo, key, sections with their lengths in bars, the chords and which instrument plays each part. Say them in five lines or fewer. Do not ask me about anything you can decide. If I gave no length, make it two and a half to four minutes, give the biggest part of the song at least 16 bars, and end with a section that takes parts away. If the song is to change slowly from one thing into another, plan it as a table: for each section of 4 to 16 bars, which parts play and with which pattern. Bring in or take out one or two parts at a time, let a new rhythm be heard thinly before it is played in full, and take things away just before the biggest moment.
   Then turn my request into three to five promises: figures that would show a stranger the song does what I asked. Take each from my words, not from what is easy to pass. For example, "hits that start sparse and off the beat" is hits in the first section: attacksPerBeat at most 0.3, and offBeatPercent at least 60. For a part, or a part in one section, attacksPerBeat, offBeatPercent, loudnessLufs, barsPlayed and coveredPercent can be measured; for a section, attacksPerBeat, offBeatPercent, loudnessLufs and partsPlaying, also as how much more than in another section; for the song, rangeLu. Say them with the plan.
2. Start from the song that Valis ships, which already plays. Use a new folder name, lower case with hyphens, in place of NAME, and stop if that folder exists:
   mkdir artifacts/NAME && cp -r ~/github/valis/scripts/song/starter/. artifacts/NAME/ && mkdir artifacts/NAME/circuits && cd ~/github/valis/circuits && cp drum-machine.ttl dub-bass.ttl quadra-strings.ttl dx7-epiano.ttl harp.ttl reverb-return.ttl "$OLDPWD/artifacts/NAME/circuits/"
3. Read song.ttl and score.ttl there. With this text they are all you need: do not read the documents or the source of Valis or Jiggy, or other songs. Change them with edit into the song you decided on: every TITLE and SLUG, the tempo, sections, chords, patterns, tunes and the plan. Replace the promises at the end of song.ttl with yours, in the same form, and name each in val:hasPromise. Keep the form of the lines. These rules are checked:
   - A one-bar pattern has 16 steps, and a four-bar pattern has 64. x is a hit, X an accent, . a rest.
   - Sections are numbered 1, 2, 3 in order. A part never has the name of a section.
   - Every chord, pattern, feel and play is named in the list at the top of score.ttl, and every section and part at the top of song.ttl.
   - Bass roots lie between 24 and 48. A part's level lies between -32 and -18.
   For another instrument, copy its file from ~/github/valis/circuits into the song's circuits folder and name it in song.ttl. These work: 909, 808 (drums); dub-bass, dx7-bass, sh101 (bass); quadra-strings, violins, inferno-choir (held chords); dx7-epiano, tonewheel-organ, polysynth, nylon-guitar (chords); harp, flute, clarinet, trumpets, dx7-bells (tunes); chimera (bowed drones); metal-clang (metal hits); nursery-wind-up-riser, impact, sub-drop (one note each, before or on a big moment). For echoes, a val:Return with dub-delay.
   For recorded sounds, only if I ask for them:
   - Find each with mcp_valis_freesound_search (two or three plain words, page_size 4, max_seconds 40, license cc0) and fetch it with mcp_valis_freesound_download, giving the song's samples folder as a full path in directory. Take 4 to 8 sounds, and use every one.
   - Copy ~/github/valis/scripts/song/samples/texture.ttl (long sounds, held and looped) and hits.ttl (short sounds) into the song's circuits folder with cp, and only then read them there and put your files on their file lines, by the names the download gave. loopEnd must be less than the length of the file.
   - Make textures one part and hits another, each with patterns that play the keys you gave. A texture is held by a 4-bar pattern with one x and val:length 64, val:gate 1.
4. Call mcp_valis_build_song with save set to draft. It plays the score, renders what changed, checks the stems and then checks the song. If it says unfinished, call it again with the same arguments. If it fails, correct what it names and call it again. For a clipped part, lower a val:Gain near the output in the song's copy of its circuit.
5. Read its reply. Promises first. For one that is broken, change the score or the arrangement until the song keeps it. Do not change the promise to fit the song, unless it was written wrongly, and then say so. One that is not measured has not passed: its reason says what to put right.
   Then read the hints. They measure what a listener notices: sections that do not differ, parts that cover one another, bars that never change. Take the one or two hints that matter most and change the score or the arrangement for them:
   - contrast or density: let a part come in or drop out, or give the section another pattern;
   - masking: change the covered part's octave or rhythm, or thin out the part named, before touching a level;
   - repetition: vary the pattern every second time, or bring back an earlier section.
   A hint that suits the song may stay.
6. After changing the files, call mcp_valis_build_song with compare set to draft and no save, and look in comparison for what your change did. Do steps 5 and 6 at most twice.
7. Call mcp_valis_mix_song with version v1 and arc true, then mcp_valis_check_song with mix set to the path it gave, brief true and save set to v1-mix.

If a Valis tool cannot be reached, stop and tell me to start Valis with its MCP server on.
Finish with the path of the mix, its loudness and range, each promise with its status and the figure measured, what you changed after the checks, and the hints you left with a reason for each. Take every figure from the last reply that has it, and say nothing about the music that no reply shows. Say that the song has been measured and that nobody has listened to it yet.
