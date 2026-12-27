# change a Valis song and compare before with after: /song-revise <song.ttl> <what to change>
Revise a Valis song: $ARGUMENTS

Give every Valis tool the full path of the song file, starting with your workspace path.

1. Call mcp_valis_check_song with arc true. Note each section's loudnessLufs and attacksPerBeat, and the hints. If it says that no stems are rendered, call mcp_valis_render_song first, with only set to at most three parts at a time.
2. Read song.ttl, and the score file it names. If I said what to change, do that. If not, choose the one hint that matters most.
3. Make one change, with edit, as small as it can be. Notes, chords, patterns and who plays when are in the score file. Sections, instruments, levels and pans are in song.ttl. Change the notes or the arrangement before a level. If a part's notes come from a script and not from a score file, stop and tell me which script.
4. If you changed the score or the sections, call mcp_valis_score_song. Then call mcp_valis_render_song with only set to the parts that changed, at most three at a time. If a section's length or the tempo changed, that is every part. A change of level or pan needs no render.
5. Call mcp_valis_check_stems with brief true, then mcp_valis_check_song with arc true. Compare with the figures from step 1. If the change did not do what it was for, undo it with edit, render those parts again and try one other way. Try at most twice.
6. Look at which versions are in the song's mixes folder, and call mcp_valis_mix_song with the next version and arc true. Never overwrite a mix.

If a Valis tool cannot be reached, stop and tell me to start Valis with its MCP server on.
Finish with what you changed, the figures before and after, any hint that went or came, and the path of the new mix. Say that it has been measured and that nobody has listened to it yet.
