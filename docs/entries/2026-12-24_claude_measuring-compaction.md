# Claude : measuring what compaction costs

`bin/measure-task.js` (H1) runs one task repeatedly and reports what the provider
counted. It has two tasks, `tariff` and `bugfix`. `tariff` is to write one function from
ten documents, each hiding one rule, so it cannot be done without remembering
what was read. Everything here is the local model, on this day.

## Results

| Task | Window | `PEASANT_COMPACT_TO` | Passed | Tokens in, median (range) | Seconds, median (range) |
|---|---|---|---|---|---|
| `bugfix` | full | 0.5 | 3 of 3 | 18,121 (17,964 to 21,667) | 57 (33 to 70) |
| `tariff` | full | 0.5 | 3 of 3 | 143,176 (140,403 to 159,485) | 200 (141 to 256) |
| `tariff` | 12,000 | 0.3 | 0 of 4 | 138,834 (133,394 to 139,349) | 197 (185 to 222) |
| `tariff` | 12,000 | 0.5 | 2 of 4 | 114,903 (85,303 to 140,967) | 131 (96 to 188) |
| `tariff` | 12,000 | 0.7 | 2 of 4 | 147,550 (98,039 to 149,063) | 132 (115 to 159) |

Seven more runs at 0.5 in the small window passed 2 of 7, making 4 of 11 in all.

- **Every failure hit the 25 turn limit with nothing written.** Every run that
  wrote the function got all 12 checks right.
- **0.3 did worst.** Between 0.5 and 0.7 four runs show no difference, so the
  default stays.
- **Tokens repeat well and time does not.** On `tariff` in the full window tokens
  stayed within about 11% of the median and seconds within 30%. A 20% difference
  in tokens can be seen there, and one in time cannot. In the small window the
  number passed is the figure to compare.

## What the failing runs do

Four runs were followed call by call with `--trace`. The three that failed did the
same thing in different ways. The model read the documents in order, peasant
shortened the early ones, and at the end their rules were gone. It then read
them all again, whole or one line at a time, and the turns ran out.

**Phase 7.2 has a flaw.** It shortens old results without a summary where that
is enough, and its reasoning was that a summary would see only their first lines
anyway. That is true, and it means neither route keeps what was learned: the
model had usually said nothing about a document before moving to the next. In
these traces 18 of 21 compactions were of that kind.

Whether 7.2 did worse than what it replaced was not measured. The old summary saw
only the first three lines of each result, which for these documents is a title.

## What follows

Notes have to be taken from the full text before it is shortened. That is the
"summarise from the whole conversation" item in `docs/improve.md` 7.3, and
`tariff` at 12,000 is the test for it: 4 of 11 now.

## After taking notes first

When the window is the limit, the compactor now asks for notes at the end of the
conversation itself, with everything read still in view and the same tools, and
then removes the older part. Shortening and the old summary remain for providers
limited by tokens a minute, and for when the request for notes does not fit or
brings none back.

| `tariff`, window 12,000 | Passed | Turns | Tokens in, median (range) | Compactions | Seconds, median (range) |
|---|---|---|---|---|---|
| Before | 4 of 11 | 25 (15 to 25) | not comparable, most runs were stopped | 3 to 8 | 72 to 252 |
| After | 10 of 10 | 16 (14 to 16) | 92,995 (87,237 to 96,075) | 2 | 180 (141 to 246) |

- **Every run got all 12 checks right**, with at most one repeated read.
- **It used fewer tokens than the full window did**, 92,995 against 143,176, because
  each turn resends less. Time was about the same.
- **Taking notes reused 80 to 98% of the request**, so its cost is mostly the
  writing: 1,163 to 1,642 tokens a time.
- **The order mattered too.** In the first trial the notes were followed by the
  user's request, which says to read every document, and the model began again at
  the first. The request now comes first and the notes after it, as progress. That
  is one trial seen going wrong, not a measured comparison.

Not measured: a conversation that really fills 64k, any hosted provider, and
notes on code instead of prose. Providers limited by tokens a minute still lose
what was read when their results are shortened.
