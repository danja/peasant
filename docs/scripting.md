# Running peasant from scripts

The contract for `peasant run`: its output modes, events and exit codes.

```sh
printf '%s\n' 'Review the error handling in src/' | peasant run --read-only --answer-only --timeout=120 -
peasant run --read-only --json "Summarize the tests in this repository"
```

`--read-only` offers `read`, `ls`, `glob`, and `grep` and skips MCP startup.
`--answer-only` prints the final answer on success. `--json` writes one JSON
event per line to stdout. Both modes send the human-readable trace to stderr.
Choose one output mode per run.

| JSONL event | Fields besides `type` |
|---|---|
| `run.started` | `schema` (currently `1`) |
| `run.session` | `session`, the ID of the saved transcript |
| `turn` | `number`, starting at 1 |
| `provider` | `name` |
| `tool.started` | `name` |
| `tool.completed` | `name`, `ok` |
| `run.completed` | `status`, `exit_code`, `answer` on success, and `question` when it needs one answered |

| Exit code | Completion status | Meaning |
|---|---|---|
| 0 | `done` | The model gave a final answer |
| 1 | `empty_reply` | The model returned repeated empty replies |
| 2 | `turn_limit` or `timeout` | The run reached its turn limit or deadline |
| 2 | `cut_off` | The final reply ran out of room and is incomplete |
| 3 | `question` | The run stopped to ask something; see below |
| 64 | `usage` | The task or invocation needs correction |
| 70 | `error` | A runtime error stopped the run |
| 130 | `interrupted` | The run was interrupted |
| 141 | none | Whatever was reading the output closed it, as `head` does, so the run stopped |

A run whose last 15 turns only read or searched must act on what it knows or
ask. If it asks, it ends with exit 3, and `question` says what it needs. Answer it with
`peasant --resume SESSION`, using the ID from `run.session`. A reminder comes
first, after 10 turns. `PEASANT_REMIND_AFTER` and `PEASANT_ASK_AFTER` change
those numbers, and 0 turns either off. Neither applies with `--read-only`,
where reading is the task.

Errors caught before `run.started`, such as conflicting output flags, exit
with a diagnostic on stderr. Once a run starts, use `run.completed` for its
final outcome.

`--timeout=SECONDS` sets a wall-clock deadline from 1 to 86,400 seconds.
Streaming provider requests have a separate idle limit of 60 seconds while
waiting for headers or the next body chunk. Set `PEASANT_STREAM_IDLE_MS` to
change that interval.
