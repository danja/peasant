# Claude : killed tasks, closed pipes and joined commands

2026-12-29

Three faults seen while driving peasant through a long `/song` run.

## A killed task lost everything

The conversation was written to the session file when a task ended. A task can run for an hour, and a killed process never reaches its end.

`runTurn` now calls `save` before each tool runs, after each result, and after a compaction. `Session.follow` works out what is new, so nothing is
written twice, and writes the local-only mark before the messages it is about. `peasant run` had the same fault and uses the same code. It no longer
rewrites the whole conversation at the end.

What can still be lost is the reply being streamed when the process dies.

## A closed pipe crashed it

`peasant sessions | head -1` ended with an `EPIPE` stack trace, because nothing listened for errors on standard output. `Terminal.onReaderGone` now does.
A listing ends normally. A run is stopped, since nobody can see it, and exits with 141, which is what a shell reports for a command ended by a closed pipe.
An interactive session does the same.

## The shell commands in `/song`

Step 2 used `cd` and then `$OLDPWD` to get back. Each command worked alone. Joined into one, the second `cd` changed `$OLDPWD`, and the path pointed into
Valis. The commands no longer change directory, and a test runs them both ways.

The fix reaches a user only when `song.md` is copied to `~/.config/peasant/commands/` again.
