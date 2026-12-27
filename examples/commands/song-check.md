# check a song as music: /song-check <song.ttl, jiggy or reaper>
Check this song as music and tell me what to change: $ARGUMENTS

1. Call one tool, once:
   - for a song.ttl: mcp_valis_check_song with its full path, starting with your workspace path, arc true and brief true. If I named a mix, give its full path as mix and leave arc out;
   - for jiggy, the song open in Jiggy: mcp_jiggy_song_check with brief true. If the answer says pending, call it again with the same arguments;
   - for reaper, the project open in REAPER: mcp_reaper_check_song with brief true.
2. Report in this order, in under 20 lines:
   - loudness and range, and the true peak if there is one;
   - each promise the song makes, if it has any, with its status and the figure measured;
   - each section with its loudness and attacks per beat, on one line;
   - each hint, where it is in the song, and one change that would answer it. A hint is a reason to listen and not a fault: if it suits this kind of song, say so.
3. Say which one change you would make first, and why.

Change nothing. Use only figures that the tool returned. If the tool failed or is not there, tell me what it said and stop.
