# Claude : first sessions with DIM

peasant connected to DIM over MCP with `dim_search` and `dim_get` only, marked
`localOnly`, on a `reader` account. Model: `glimmer` through the `llamacpp`
profile. Run in an empty workspace with only `write` and `edit` allowed. Token
counts are the server's own `usage` figures.

| Session | Turns | Tokens in | Tokens out | Time |
|---|---|---|---|---|
| `/recall` on peasant's rate limits | 3 | 10,469 | 795 | 19.2 s |
| `/recall` on ELFQuake's purpose | 3 | 10,696 | 777 | 19.1 s |
| `/recall` on something not in DIM | 2 | 5,161 | 409 | 10.2 s |
| Find a figure in DIM and write it to a file, no `/recall` | 4 | 21,001 | 508 | 15.0 s |

One run each, so these show the scale and not a comparison.

- **Idle cost: 269 tokens a turn.** The same one-word prompt cost 2,035 tokens
  with DIM's two tools and 1,766 without. Two runs each, identical.
- **Quality.** Both `/recall` answers cited DIM. The third session said that
  nothing relevant was found and did not guess.
- **The limit matters.** `/recall` asks for five results: 2,105 to 2,648
  characters. Without it the model set no limit, and the search result was cut at
  peasant's 8,000 character cap, adding about 2,700 tokens to every later turn.
- **Long pages are cut in the middle.** `dim_get` on the rate-limit page hit the
  cap both times, and the missing part is not announced to the user.
- **On Groq this would not be comfortable.** The largest single request was 7,163
  tokens against 8,000 a minute. It does not arise while DIM is `localOnly`.

So of the DIM-side changes in `docs/improve.md` phase 3, the compact text format
and a smaller default limit for search are the ones these runs support.

The sessions were driven by a throwaway script that calls the same `build` and
`Loop` as the CLI.

`/recall` was then run once in the interactive session: 3 turns, 9,711 tokens in,
718 out, with links in the answer. Tool results show there as a bare `{`, because
DIM answers in JSON and the display prints the first line. Compact text answers
would fix that too.

## After compact answers in DIM

DIM then gained `format: "text"` and a default of 10 search results, and
`/recall` asks for text. The same prompts, run once each with DIM's new MCP code
in front of the same live data:

| Session | Tokens in before | After | Search result before | After |
|---|---|---|---|---|
| `/recall` on rate limits | 10,469 | 9,569 | 2,415 chars | 775 |
| `/recall` on ELFQuake | 10,696 | 9,768 | 2,648 chars | 1,017 |
| Figure into a file | 21,001 | 17,978 | cut at the cap | 4,717 |

- **Searches are about a third of the size, sessions only 9 to 14% cheaper.** The
  page read by `dim_get` is now most of the cost.
- **The new arguments are not free.** Idle cost rose from 269 to 323 tokens a turn.
- **Without `/recall` the model chose JSON**, though the description says text is
  shorter. The saving there came from the smaller limit.

## After `maxChars` in DIM

DIM's reading tools then gained `maxChars`. Same set-up, one run each. "Late" asks
about a list near the end of an 11,019 byte page.

| `/recall` session | No `maxChars` | 4,000, then 7,500 if cut short | 7,500 once |
|---|---|---|---|
| Rate limits | 9,569 | 14,977 | 9,805 |
| ELFQuake | 9,768 | 8,751 | 10,131 |
| Late | not run | 15,048 | 10,326 |

- **It buys honesty, not tokens.** peasant's own cap already held a page to 8,000
  characters. The gain is that the model knows a page was cut, and `/recall` now
  tells the reader.
- **Starting small and reading again was worse.** The second read starts from the
  top, so the model pays for the first part twice. It also answered "Late" from
  the first part without saying the rest was unread. `/recall` reads once instead.
- **"Late" is still not answered.** With one read the model chose other pages and
  said it had not found the list. No setting of `maxChars` below peasant's cap
  reaches the end of that page, which peasant's own middle cut did keep.
- **Idle cost is now 377 tokens a turn**, up from 323.

## After `from` in DIM

A page cut by `dim_get` now ends with the number to continue from, and `/recall`
may read on. Same set-up; "Late" was run twice, the others once.

| `/recall` session | One read | Reading on |
|---|---|---|
| Rate limits | 9,805 | 15,979 |
| ELFQuake | 10,131 | 10,228 |
| Late | 10,326, not answered | 16,089 and 16,133, answered |

- **"Late" is answered.** Both runs gave all three items from the end of the
  page, and they match the source.
- **It costs about 6,000 tokens when used**, because every turn resends what was
  read before. The rate-limit question used it too, though its answer without
  the rest of the page was already sound.
- **Idle cost is now 407 tokens a turn**, up from 377. Search and context
  options account for part of that. If it matters, shorten the descriptions.

## A failure in real use, and the fix

With DIM rebuilt, the first interactive `/recall` of the "Late" question failed:
26,079 tokens, three chunks of the wrong page, nothing found. It said so. Two
causes:

- **The search words.** `valis rate limit` ranks the right page first, `valis rate
  limit mistakes` sixth, and `/recall` asks for five. "Mistakes" describes the
  answer wanted and is not in the page. `/recall` now leaves such words out, and
  may search a second time before opening anything.
- **JSON pages.** `dim_get` returned archive pages as JSON. The entries above
  saying that pages are cut at a heading or paragraph were wrong for those: the
  tests used plain text. They now come as Markdown.

"Late", five runs of each, alternating. The new runs used DIM's new MCP code with
a stand-in for the archive route, because the running DIM did not have it yet:

| | Answered | Tokens in, answered runs |
|---|---|---|
| Before | 4 of 5 | 16,079 to 16,179 |
| After | 5 of 5 | 15,863 to 15,893 |

The run that failed searched for `valis rate limit mistakes`. All five new runs
searched for `valis rate limit`. Five runs cannot show that the failure is gone,
and the instruction names the very word that caused it, so other questions may
still find a way to miss.

A question with no answer in DIM now costs more, 11,286 tokens against 5,161,
because it searches twice and opened a page. It still said nothing was found.

## Write tools and shorter descriptions in DIM

DIM gained `dim_add_task`, `dim_move_task` and `dim_save_note`. The local model
tried them on an in-memory DIM holding invented data:

| Asked | Result | Tokens in |
|---|---|---|
| Add a task to this repository's project | Right project, date and priority | 8,288 |
| Mark a task done | Found it and moved it | 8,356 |
| Save a new page | Saved | 5,295 |
| Add a line to a page | Added, but the title went into the text | 11,498 |

The last came from `dim_get` showing the title as a heading. It is now a `Title:`
line, and three further edits were clean.

DIM's two reading tools now cost 341 tokens a turn, from 407. With the three write
tools as well it is 792.
