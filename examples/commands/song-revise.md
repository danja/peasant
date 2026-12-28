# change a Valis song and compare before with after: /song-revise <song.ttl> <what to change>
Revise a Valis song: $ARGUMENTS

Give every Valis tool the full path of the song file, starting with your workspace path.

1. Look at which versions are in the song's mixes folder. The next one is yours: v2 after v1. Call mcp_valis_build_song with save set to v2-before (with your version's number). It renders what is out of date and checks the song. If that name is used, add a letter to it. If the reply says unfinished, call it again with the same arguments. Read the promises and the hints.
2. Read song.ttl, and the score file it names. For a question about the form of a line, look once in ~/github/valis/docs/songs.md with grep, never in the source of Valis or Jiggy. If that does not answer it, use a form you know works, or stop and ask me. If I said what to change, do that. If not, mend a broken promise, or else choose the one hint that matters most. If I asked for something a figure can show, add it to song.ttl as a val:Promise in the form of those there, and name it in val:hasPromise. If the song has none, the form is:
   :sparse-hits a val:Promise ; val:part "hits" ; val:section "intro" ; val:measure "attacksPerBeat" ; val:atMost 0.3 .
3. Make one change, with edit, as small as it can be. Notes, chords, patterns and who plays when are in the score file. Sections, instruments, levels and pans are in song.ttl. To open a filter or raise a reverb over a section, add a line to song.ttl and name it in val:hasMove. The knob is the lv2:symbol of a val:Param in the part's circuit, or "fader" in dB:
   :pad-opens a val:Move ; val:part "pad" ; val:knob "brightness" ; val:section "chorus" ; val:toSection "chorus-2" ; val:fromValue 700 ; val:toValue 3500 .
   For ghost notes or a busier bar at the end of a phrase, add a line to the score file and name it in val:hasFill:
   :kit-ghosts a val:Fill ; val:part "kit" ; val:section "verse" ; val:every 4 ; val:amount 0.3 ; val:vary true .
   For another style of drums, bass or chords, see the styles Valis has with grep -h '^# style' ~/github/valis/scripts/song/styles/*.ttl, and add one to the end of the score file with cat. It gives :STYLE-beat, :STYLE-lift, :STYLE-thin, :STYLE-bass and :STYLE-chords. Copy the instruments that line names from ~/github/valis/circuits.
   Change the notes or the arrangement before a level. If a part's notes come from a script and not from a score file, stop and tell me which script.
4. Call mcp_valis_build_song with compare set to the name you saved in step 1, and no save. It renders only what your change reaches. If it fails, correct what it names. Mend any slip its warnings name in what you wrote. comparison lists what moved: do not work it out yourself. If the change did not do what it was for, undo it with edit and try one other way, then build again. Try at most twice.
5. Call mcp_valis_mix_song with your version and arc true. Never overwrite a mix.

If a Valis tool cannot be reached, stop and tell me to start Valis with its MCP server on.
Finish with what you changed, the changes in comparison that matter with both figures, any hint that went or came, each promise with its status, and the path of the new mix. Take every figure from the last reply that has it, and say nothing about the music that no reply shows. Say that it has been measured and that nobody has listened to it yet.
