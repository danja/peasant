# write, check and mix a new song with Valis: /song <what it should be like>
Write a song with Valis from this request: $ARGUMENTS

Work in this order. Give every Valis tool the full path of the song file, starting with your workspace path.

1. Decide the title, tempo, key, sections with their lengths in bars, the chords and which instrument plays each part. Say them in five lines or fewer. Do not ask me about anything you can decide.
2. Start from the song that Valis ships, which already plays. Use a new folder name, lower case with hyphens, in place of NAME, and stop if that folder exists:
   mkdir artifacts/NAME && cp -r ~/github/valis/scripts/song/starter/. artifacts/NAME/ && mkdir artifacts/NAME/circuits && cd ~/github/valis/circuits && cp drum-machine.ttl dub-bass.ttl quadra-strings.ttl dx7-epiano.ttl harp.ttl reverb-return.ttl "$OLDPWD/artifacts/NAME/circuits/"
3. Read song.ttl and score.ttl there, and change them with edit into the song you decided on: every TITLE and SLUG, the tempo, sections, chords, patterns, tunes and the plan. Keep the form of the lines. These rules are checked:
   - A one-bar pattern has 16 steps, and a four-bar pattern has 64. x is a hit, X an accent, . a rest.
   - Sections are numbered 1, 2, 3 in order. A part never has the name of a section.
   - Every chord, pattern, feel and play is named in the list at the top of score.ttl, and every section and part at the top of song.ttl.
   - Bass roots lie between 24 and 48. A part's level lies between -32 and -18.
   For another instrument, copy its file from ~/github/valis/circuits into the song's circuits folder and name it in song.ttl. These work: 909, 808 (drums); dub-bass, dx7-bass, sh101 (bass); quadra-strings, violins, inferno-choir (held chords); dx7-epiano, tonewheel-organ, polysynth, nylon-guitar (chords); harp, flute, clarinet, trumpets, dx7-bells (tunes).
4. Call mcp_valis_score_song, then mcp_valis_read_song. If either names a problem, correct the file and call it again.
5. Call mcp_valis_render_song with only set to at most three parts at a time, until every part is rendered. Then call mcp_valis_check_stems with brief true. Correct any problem it names.
6. Call mcp_valis_check_song with arc true, and read its hints. They measure what a listener notices: sections that do not differ, parts that cover one another, bars that never change. Take the one or two hints that matter most and change the score or the arrangement for them:
   - contrast or density: let a part come in or drop out, or give the section another pattern;
   - masking: change the covered part's octave or rhythm, or thin out the part named, before touching a level;
   - repetition: vary the pattern every second time, or bring back an earlier section.
   Then repeat steps 4 to 6. Do this at most twice. A hint that suits the song may stay.
7. Call mcp_valis_mix_song with version v1 and arc true, then mcp_valis_check_song with mix set to the path it gave.

If a Valis tool cannot be reached, stop and tell me to start Valis with its MCP server on.
Finish with the path of the mix, its loudness and range, what you changed after the checks, and the hints you left with a reason for each. Say that the song has been measured and that nobody has listened to it yet.
