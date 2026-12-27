# change a Valis instrument and compare before with after: /instrument-revise <instrument.ttl> <what to change>
Revise a Valis instrument: $ARGUMENTS

Give every Valis tool full paths, starting with your workspace path. A figure is measured, not heard: never say that something sounds good. Work in the instrument's folder; its test notes are in renders and its recordings, if any, in reference.

1. Read the circuit. If a script in its folder writes it, change the script and run it, and never the circuit by hand. Copy the circuit, any .partials file and that script into a new folder, before-1 (or the next number that is free), so that nothing is lost.
2. Call mcp_valis_load_file on the circuit, then mcp_valis_play_keys, which plays many keys in one call and answers with a table: six keys or so across the range it is made for, or every key if the change is about all of them, with velocities 0.3 and 1 if it is about how hard it is played, a sentence that names the sound, and renders/before-1 (with your number) as folder. Never render keys one at a time.
3. Say in one line which figure of that table, or which answer of mcp_valis_listen, would show that the change has worked, and which must stay as they are. How loud a key is, is its lufs, not its peak. If I did not say what to change, take the last thing the circuit's comment or the recordings show to be wrong.
4. Make one change, as small as it can be. Call mcp_valis_describe_element for any element you have not read: port names are exact. What the change is about decides where it goes:
   - The attack or how long it rings: the envelope, or the modes and decay of a bank. Darker or brighter: the filter, the brightness, or what strikes it. Louder: the val:Gain, last. Keys of a struck instrument that are not equally loud: look at the strike first. If it is a burst of val:Noise, put a val:Mallet in its place, as ~/github/valis/circuits/free-bell.ttl has it, and set the gain again.
   - A new knob: a val:Param on a port that is there, with a slot no other uses.
   - A val:Partials instrument with a poor call, or one that lacks a call: mcp_valis_trace_sound. It writes the whole file unless append is true, so trace each stretch that should stay again, or append and leave the old call out of the comment's list of keys. Leave brightness at 0 and noise at 1 unless I asked for a sound unlike the recording.
5. Call mcp_valis_load_file and mcp_valis_lint, and mend what they name. Play the same keys into renders/after-1, and call mcp_valis_compare on one or two pairs. If the figure from step 3 did not move the right way, or another one moved that should not have, undo the change and try one other way. Try at most three times.
6. Call mcp_valis_check_stability. If the instrument has a demo.mid, render it again to renders/demo-after-1.wav. Make the comment at the top of the circuit true again.

If a Valis tool cannot be reached, stop and tell me to start Valis with its MCP server on.
Finish with what you changed, a table of the figures from step 3 before and after, anything else that moved, and the paths of the circuit, of the copy in before-1 and of the new demo. Take every figure from a reply that has it. Say that it has been measured and that nobody has listened to it yet.
