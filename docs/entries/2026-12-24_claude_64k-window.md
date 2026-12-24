# Claude : working in a 64k window

Danny asked how peasant could do better with a model that has a 64k context
window. The local model here is exactly that: 65,536 tokens, which peasant
already knows. The measurements
below were made before anything was changed. The plan is phase 7 of
`docs/improve.md`, and the last section covers the fixes made the same day.

## DIM after its rebuild

The new tools, the shorter descriptions and the per-account instructions are
live. peasant's account is still a `reader`, so the three write tools were not
tried against the running DIM. Search as text, project lookup by repository and
wiki pages with a revision number all answered as intended.

## Compaction forgets the task it is in the middle of

`keepRecent` promises that the last six messages are never summarised away. In a
single long task it keeps none. `ContextBudget.safeBoundary` never lets the kept
part begin at a tool call, and after the first message such a task is nothing but
tool calls and their answers, so the boundary runs to the end.

A conversation of 30 messages, one request and 14 file reads, came back as the
system message, the notes, and "Understood. Continuing from those notes." The
request itself was gone except for what the notes said about it.

On the real model, with 12 files read: 43,868 estimated tokens became 869. The
notes did preserve the request, but only the opening line of each file, and the
model's next step was to search all 12 files again.

## Other faults found

| Fault | Evidence |
|---|---|
| No room is kept for the reply | `fits()` accepts a request that fills the whole window |
| A reply cut off by the window is reported as finished | A stub reply with `finishReason: 'length'` ended the run with `finished`. Nothing in `Loop.js` reads the field |
| An oversized request ends the turn | The server answered 400 "exceeds the context window", which `classify()` calls our own mistake, so nothing compacts and tries again |
| The fallback can be unable to shrink anything | 40 `write` calls, 122,197 estimated tokens: "nothing left to remove". It shortens tool results but not the file contents inside calls, and cannot drop part of a single task |

## Where the tokens go

- **Tool results** are 72% of the estimated tokens in the 24 saved sessions.
  Two sessions reached about 47,000. The median was 2,363.
- **Fixed cost per turn** is about 1,200 tokens: tools 738, prompt 132, DIM's two
  tools 341. That is under 2% of the window.
- **A default `read` loses its middle** for 50 of this repository's 165 `.js` and
  `.md` files, because 400 lines is often more than the 8,000 character cap. The
  closing note still says to continue after the last line, not where the gap is.

## The estimate is far too high for a local model

The 12 file conversation was estimated at 43,868 tokens and was 24,408. The
correction learns from each reply, but starts from no knowledge each time. With
that same error, the estimate would be 1.40 times the truth after one reply, 1.13
after five and 1.07 after ten.

## Changing history is expensive here

The same conversation, 24,408 tokens, one run of each:

| Request | Tokens reused | Wait for the first token |
|---|---|---|
| First time | 0 | 13.9 s |
| Sent again unchanged | 24,406 | 0.3 s |
| One early tool result shortened (22,361 tokens) | 0 | 12.8 s |

So trimming a little on every turn would make every turn slow. It is better to
compact rarely, and to cut deeply when it happens.

## After fixing the faults

Phase 7.1 is built. The task was the same throughout: list the exported classes in
12 files, on the local model. One run of each, so the token figures are only a
guide. Every answer was checked against the source and was correct.

| Situation | Compaction, estimated tokens | Turns | Tokens in | Time |
|---|---|---|---|---|
| 12 files read, then compacted | 43,833 to 9,713 | 7 | 80,092 | 118 s |
| Same, summary told that later messages are kept | 43,833 to 9,695 | 4 | 82,344 | 44 s |
| Window really exceeded, its size misconfigured | 174,552 to 10,213 | 6 | 127,402 | 83 s |
| Whole task with a 16,000 token window | 30,796 to 1,624, then 15,769 to 9,521 | 5 | 21,835 | 113 s |

- **The request survived word for word in all four.** Before, only the notes held it.
- **The summary did not know about the messages kept after it**, and listed files
  as unread that were there in full. Told so, the model reread only the nine files
  that had been summarised. The notes still ask to "confirm" the other three.
- **Rereading is now the main cost.** The notes hold file headings, not findings, so
  the model reads again to answer. That is what 7.2 is for.
- **In the 16,000 window the model asked for 12 files at once**, and all of them
  were shortened before it had seen any. It recovered by searching. Shortening
  the oldest first would have kept some.

`npm test`: 674 passed, none skipped. ripgrep was installed the same day, so the
search parity checks ran on this machine for the first time.

## After phase 7.2

Shortening the oldest results first, keeping recent work by size, whole-line reads,
and sizes taken from the provider's own count. Same task and model, one run of each,
all answers correct:

| Situation | 7.1: turns, tokens in, time | 7.2: turns, tokens in, time |
|---|---|---|
| Window really exceeded | 6, 127,402, 83 s | 5, 188,512, 104 s |
| Whole task, 16,000 token window | 5, 21,835, 113 s | 7, 52,205, 134 s |
| 12 files read, 34,000 token window | not run | 6, 60,517, 59 s |

- **This task did not get cheaper.** Keeping more of the conversation means sending
  more each turn, and class names are quick to find again by searching, so this
  task gains little from what was kept. One run each cannot separate that from
  chance. A task that depends on what it read earlier is needed: H1.
- **What did change for certain.** No summary request was needed in the first and
  third rows. No read loses its middle, where 50 of 165 files did. The size is
  exact after every reply, where it had been 1.40 times too high after the first,
  so compaction in a 64k window now starts at about 45,900 real tokens.
- **Interrupts.** The loss of steps taken after a compaction was real: a test
  through the command line fails without the fix.

`npm test`: 688 passed, none skipped.
