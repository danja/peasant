# write words for a finished Valis song and have them sung as a guide: /lyrics <song.ttl> <what it is about>
Write lyrics for a Valis song and make a guide vocal: $ARGUMENTS

Give every Valis tool the full path of the song file, starting with your workspace path. A guide vocal shows a singer how the words sit on the tune. It is sung by a synthetic voice, and it is not a finished vocal.

1. Call mcp_valis_build_song with no save. It must say that nothing is wrong before you add anything; if the song is broken, stop and tell me. Read song.ttl and the score file it names. If a part already has val:singer, stop and ask me whether to replace its words. Look at which versions are in the song's mixes folder.
2. Decide where the voice sings, and say it as a table: each section, with its bars, and "voice" or "no voice". Leave the first and the last section without it unless I ask. The same words come back in every chorus. Write other words for each verse. Say in one sentence what the song is about.
3. Write a tune for the verse and one for the chorus, as patterns of four bars in the score file, in this form. Do not write them yet.
   :voice-chorus a val:Pattern ; val:bars 4 ; val:hasLane
       [ val:key 52 ; val:length 4 ; val:steps "x...|....|x...|....|x...|....|....|....|x...|....|x...|....|....|....|....|...." ] ,
       [ val:key 54 ; val:length 4 ; val:steps "....|x...|....|x...|....|....|....|....|....|x...|....|x...|....|....|....|...." ] ,
       [ val:key 50 ; val:length 6 ; val:steps "....|....|....|....|....|x...|....|....|....|....|....|....|....|....|....|...." ] ,
       [ val:key 47 ; val:length 8 ; val:steps "....|....|....|....|....|....|....|....|....|....|....|....|x...|....|....|...." ] .
   - There is one lane for each pitch, with val:key as a MIDI key. Each lane has 16 steps a bar, so 64 in four bars. Never put an x on the same step in two lanes: a voice sings one note at a time.
   - Use keys from 47 to 60, and only notes of the song's key. Move mostly in steps. If a part already plays a tune in the chorus, follow it an octave or two lower where you can.
   - Have 10 to 16 notes in four bars, on beats or half beats, mostly two or more steps apart. Leave the last bar, or the last half of it, empty: a singer breathes there. A note may last until the next one: make val:length longer for it.
   - In the chorus, the title or the line that comes back starts on the first beat of a bar. Make its last note long, and rest after it. Do not put a note on every beat: give the words a rhythm, quick and then held.
   - Count the x marks in each pattern, all lanes together. That is the number of syllables in each line of words: 11 in the example.
4. Add the voice as the last part, with the next free val:index:
   :voice a val:Part ; val:index 9 ; val:singer "gecko" ; val:level -17 ; val:highpass 90 .
5. Write the words on the plays:
   :voice-in-chorus a val:Play ; val:section "chorus" ; val:part "voice" ; val:pattern :voice-chorus ;
       val:words "Sparks fly off the an-vil, threads run through the loom / Ham-mer and the shut-tle, sing-ing in the room" .
   - There is one line for each time the pattern is played, with / between lines: a section of 16 bars with a pattern of four bars needs four lines.
   - Each line has one syllable for each note, in order. Put a hyphen between the syllables of a word, and none at the end of a line. _ holds a syllable over one more note, and . leaves a note out.
   - Put the strong syllable of a word on a beat, and the rhyme on the last note of a line. Use plain words that are easy to sing. Write words of your own: never use lines from a song that exists.
   - Write no digits and no abbreviations. Use a comma where the singer would breathe.
   Before you send anything, count the syllables of every line against its notes, line by line, and change the words that do not fit. Keep it good English: never leave out a small word to make a line fit.
   Add the patterns, the part and the plays with one call of mcp_valis_edit_song, whose edits are a list such as [ { "op": "put", "turtle": "..." } ], with the whole statements in turtle. It puts each in the right file and in the lists at the top. Later, { "op": "set", "name": "voice-in-chorus", "turtle": "val:words \"...\"" } changes the words of one play. Never change these files with a script.
6. Call mcp_valis_build_song with no save. Before it renders anything, it counts the syllables of every line and names every line that does not fit its notes, or a word given the wrong number of syllables, with the sounds it is said with. Correct the words of all of them in one call, not the tune, and call it again until it passes. If it says unfinished, call it again with the same arguments. If it says that it was built without the singing voice, stop and tell me: Valis needs building with VALIS_WITH_GECKO. The words are then in the MIDI file all the same.
   If its warnings name words that are not in the dictionary, look at the sounds it guessed: where they are wrong, divide the word into words inside it (grave-shift), or choose another. Mend a clash or a note out of range. After a change, build again.
7. Call mcp_valis_mix_song with the version guide and arc true (guide-2 if there is a guide). Never overwrite a mix. Then set val:silent true on the voice with mcp_valis_edit_song, so that later mixes are without it. Do not mix again.
8. Write the lyrics for a person to read, without hyphens and with no marks for held notes, to docs/lyrics.md in the song's folder: what the song is about, then each section with its name and its bars counted from 1 in the song, the instrumental ones too. If that file exists, use another name.
9. Make an MP3 of the mix with the guide, beside it and with the same name, putting the song's own folder, mix and title in place of SONG, MIX and TITLE. It takes one command, which never replaces a file:
   ffmpeg -n -v error -i SONG/mixes/MIX.wav -b:a 256k -metadata title="TITLE (with guide vocal)" -metadata comment="Guide vocal: Geckospeach by Dan Brickley, https://danbri.org" SONG/mixes/MIX.mp3
   If ffmpeg is not installed, go on without it and say so at the end.

If a Valis tool cannot be reached, stop and tell me to start Valis with its MCP server on.
Finish with the words, the paths of the mix with the guide and its MP3, the sung stem (wavs/voice.wav), its MIDI file (midi/voice.mid, with the words on the notes) and the lyric sheet, the words whose sound the voice guessed, and how to hear the guide in later mixes (take val:silent out). Say that the voice is Gecko, which is Geckospeach by Dan Brickley (danbri.org), and that it must be credited if a recording of it is published. Say that nobody has listened to it yet.
