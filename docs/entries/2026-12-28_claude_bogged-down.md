# A run that is bogged down asks

2026-12-28

A `/song-revise` run spent about ten minutes searching Valis's source for one fact about the score format and changed nothing. The user asked that
a run like that ask instead of digging on.

## What it does

The loop counts turns in a row that only read or searched. After 10 the last tool result carries a reminder: say what you are looking for, act, or ask. After 15
further searching is refused, and the model must act, answer or ask. If it still searches, two turns later the question is written for it from what it
last looked at. `peasant run` ends with exit 3 and the question; an interactive session prints it and waits. Doing something starts the count again.

## What measuring changed

- **The count could not go by which tools change things.** The lost run did most of its searching with `grep` and `sed` through `bash`, which has to count as
  changing things for the permission policy. `onlyLooks` reads the command.
- **The first guess, 8 and 15 calls, was in the wrong unit.** Making an instrument starts with a lot of reading, and some runs made over 20 such calls in a row and
  went on to finish. Counted in turns, 42 recorded runs separate cleanly: four reached 10, and only the lost one reached 15.
- **A real model found what the scripted tests did not.** Told to ask, it ran a script, searched once more and then asked properly. The script had cleared the
  reminder, so its question was reported as a finished run with exit 0. `QUESTION:` is now recognised at any time after the first reminder.

## Limits

Searching through a script in Python counts as doing something, since nothing can tell from outside. A run that edits in circles is not caught; the turn limit is what stops it.
