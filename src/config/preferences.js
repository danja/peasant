// Every tunable constant, in one place, each with the reason it has the value
// it has. Nothing in src/ may hardcode one of these.
//
// Note what is *not* here: rate limits and context windows. Those are never
// constants at all -- they are read from `x-ratelimit-*` response headers and
// the model catalogue, because every published figure for these free tiers
// turned out to be wrong (docs/providers.md). RateLimiter holds no limit values
// of its own and a profile holds only header *names*, so a hardcoded limit has
// nowhere to live rather than merely being discouraged.

export const DEFAULTS = Object.freeze({
  // Rotate to another provider when the preferred one is blocked?
  //
  // On by default, and it is most of the value of using free tiers: Groq allows
  // 8,000 tokens a minute and Mistral 625,000, so the difference between
  // stalling and not is usually just asking someone else. Turn it off to pin
  // every request to the first provider in PEASANT_PROVIDERS and wait however
  // long that takes -- useful when comparing models, or when one provider's
  // output is the only one you trust for a task.
  rotate: true,

  // How long to stall for a *preferred* provider before settling for a less
  // preferred one that is free now.
  //
  // The configured order is a decision the user made, so it is worth a short
  // wait; five seconds is not. Below this, wait; above it, rotate.
  // Reduced from 5000ms to 1000ms to be more conservative about rate limits
  maxWaitMs: 1_000,

  // How long to back off after a 429 that carries no `retry-after`.
  //
  // Mistral's 429 has an empty body and no retry-after (docs/providers.md), so
  // for most providers this is all we have. A tight retry loop against a free
  // tier is how an account earns a longer cooldown, so it is deliberately not
  // a second or two.
  backoffMs: 20_000,

  // Cap on a single tool result, in characters, before head/tail truncation.
  //
  // Deliberately small. At Groq's measured 8,000 tokens a minute, one careless
  // file read costs most of a minute of budget.
  maxToolResultChars: 8_000,

  // Fraction of the model's context window at which the conversation is
  // compacted. A fraction rather than a number of tokens, because the window
  // differs per model and is read from the catalogue.
  compactAt: 0.7,

  // How far to cut when compacting, as a fraction of the size that triggered it.
  //
  // Changing anything already sent makes a local server process the whole
  // conversation again, 12.8 seconds against 0.3 when measured, so compaction
  // should be rare. Half leaves a 64k window about 23,000 tokens in use, and
  // room for as much again before the next time.
  compactTo: 0.5,

  // Fraction of the context window kept back for the reply.
  //
  // Request and reply share one window, and a model that reasons can spend
  // thousands of tokens before its first visible word. A fifth is 13,000 tokens
  // of a 64k window, and still leaves most of an 8k one usable. Below the 30%
  // that compactAt leaves free, so in ordinary use compaction happens first.
  replyReserve: 0.2,

  // How many times the agent may call a tool and look again before giving up.
  //
  // A model stuck in a loop would otherwise spend a day's quota in a few
  // seconds. Twenty five is enough for any task these models finish and short
  // enough that a loop is caught while it is still cheap.
  maxTurns: 25,

  // Turns in a row that only read or search, after which the model is reminded
  // to say what it is after, and then after which it must ask. 0 turns one off.
  //
  // Measured over 42 real runs on 2026-12-28: four looked for ten turns
  // together, three of which went on to finish. One reached fifteen, and it was
  // lost, searching another project's source for a fact it could have asked for.
  remindAfter: 10,
  askAfter: 15,

  // Messages /compact leaves alone at the end of a conversation. Automatic
  // compaction knows the limit, so it keeps as much as compactTo allows instead
  // of counting. The most recent exchange is what the model is actually working from, and a summary
  // of it would lose exactly the detail in use.
  //
  // Mechanical compaction will still cut into this when nothing else fits:
  // on a small budget the tool schemas can cost more than the whole recent
  // window, and then keeping six messages is not a policy but a guarantee of
  // failure.
  keepRecent: 6,

  // Ceiling on one response, in tokens.
  //
  // Not a rate limit and not a context window -- those are discovered, never
  // written down. This is a choice: how much output peasant is willing to ask
  // for in a single turn. It exists because the Anthropic Messages format
  // *requires* an explicit ceiling and has no server-side default to fall back
  // on, so without a value here that format cannot send a request at all.
  //
  // Eight thousand is about the size of a substantial file rewrite, and small
  // enough that a model which starts rambling is cut off while it is still
  // cheap. Formats that do not require it are not sent it, so raising this
  // changes nothing for the providers that were here first.
  maxOutputTokens: 8_000,

  // How many sessions to keep. They are small -- a long one is tens of
  // kilobytes -- but nothing was removing them, and an unbounded directory of
  // transcripts is a slow leak and a growing pile of whatever the workspace
  // contained. Old enough to have forgotten, recent enough to still resume.
  keepSessions: 100,

  // How long `peasant doctor` waits for a provider to answer its tool-call
  // check before calling it a failure.
  //
  // A diagnostic that hangs is a bad diagnostic, and hanging is a real outcome
  // here rather than a hypothetical: two models in NVIDIA's catalogue returned
  // nothing at 45 seconds and nothing again at 150 (docs/providers.md). Thirty
  // seconds is well beyond the slowest passing check measured -- NVIDIA's was
  // 3.3 s -- and short enough that seven providers cannot cost a coffee break.
  // Never reached on a healthy provider, so it does not need to be generous.
  toolCheckTimeoutMs: 30_000,

  // How long an MCP server has to answer each step of connecting.
  //
  // Servers connect together, so this is roughly the most a dead one can add to
  // a start. Not shorter, because `npx -y some-server` downloads the server
  // the first time it runs, and giving up during that looks like a broken one.
  mcpConnectTimeoutMs: 20_000,

  // Give local models time to load while bounding silence on hosted providers.
  streamIdleMs: 60_000,

  // How much of a session `peasant serve` shows a browser that connects late or
  // comes back, in characters. The conversation itself is not affected. Enough
  // for several long tasks, and small enough to send again each time a phone
  // wakes up.
  webBacklogChars: 200_000,
});

// Environment variable for each, so everything tunable is tunable from .env.
const ENV_KEYS = Object.freeze({
  rotate: 'PEASANT_ROTATE',
  maxWaitMs: 'PEASANT_MAX_WAIT_MS',
  backoffMs: 'PEASANT_BACKOFF_MS',
  maxToolResultChars: 'PEASANT_MAX_TOOL_RESULT',
  compactAt: 'PEASANT_COMPACT_AT',
  compactTo: 'PEASANT_COMPACT_TO',
  replyReserve: 'PEASANT_REPLY_RESERVE',
  maxTurns: 'PEASANT_MAX_TURNS',
  remindAfter: 'PEASANT_REMIND_AFTER',
  askAfter: 'PEASANT_ASK_AFTER',
  keepRecent: 'PEASANT_KEEP_RECENT',
  maxOutputTokens: 'PEASANT_MAX_OUTPUT_TOKENS',
  keepSessions: 'PEASANT_KEEP_SESSIONS',
  toolCheckTimeoutMs: 'PEASANT_TOOL_CHECK_TIMEOUT_MS',
  mcpConnectTimeoutMs: 'PEASANT_MCP_CONNECT_TIMEOUT_MS',
  streamIdleMs: 'PEASANT_STREAM_IDLE_MS',
  webBacklogChars: 'PEASANT_WEB_BACKLOG',
});

export const TUNABLE_ENV_VARS = Object.freeze(Object.values(ENV_KEYS));

const TRUE = ['1', 'true', 'yes', 'on'];
const FALSE = ['0', 'false', 'no', 'off'];

function readBoolean(raw, name) {
  const v = String(raw).trim().toLowerCase();
  if (TRUE.includes(v)) return true;
  if (FALSE.includes(v)) return false;
  throw new Error(`${name} must be one of ${[...TRUE, ...FALSE].join(', ')}; got ${JSON.stringify(raw)}`);
}

function readNumber(raw, name, { min, max, integer }) {
  const n = Number(String(raw).trim());
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number; got ${JSON.stringify(raw)}`);
  if (integer && !Number.isInteger(n)) throw new Error(`${name} must be a whole number; got ${JSON.stringify(raw)}`);
  if (n < min || n > max) throw new Error(`${name} must be between ${min} and ${max}; got ${n}`);
  return n;
}

// Exported because `/turns` sets the same limit and must accept the same range.
export function readTurnLimit(raw, name) {
  return readNumber(raw, name, { min: 1, max: 200, integer: true });
}

// No inline fallbacks: a setting that cannot be parsed is an error naming the
// variable, not a silent reversion to the default. A typo in .env that halves
// your throughput and says nothing is the failure this prevents.
export function preferences(env = {}) {
  const out = { ...DEFAULTS };

  const set = (key, read) => {
    const raw = env[ENV_KEYS[key]];
    if (raw === undefined || raw === '') return;
    out[key] = read(raw, ENV_KEYS[key]);
  };

  set('rotate', readBoolean);
  set('maxWaitMs', (r, n) => readNumber(r, n, { min: 0, max: 600_000, integer: true }));
  set('backoffMs', (r, n) => readNumber(r, n, { min: 0, max: 3_600_000, integer: true }));
  set('maxToolResultChars', (r, n) => readNumber(r, n, { min: 100, max: 1_000_000, integer: true }));
  set('compactAt', (r, n) => readNumber(r, n, { min: 0.1, max: 0.95, integer: false }));
  set('compactTo', (r, n) => readNumber(r, n, { min: 0.1, max: 0.9, integer: false }));
  set('replyReserve', (r, n) => readNumber(r, n, { min: 0, max: 0.8, integer: false }));
  set('maxTurns', readTurnLimit);
  set('remindAfter', (r, n) => readNumber(r, n, { min: 0, max: 200, integer: true }));
  set('askAfter', (r, n) => readNumber(r, n, { min: 0, max: 200, integer: true }));
  set('keepRecent', (r, n) => readNumber(r, n, { min: 2, max: 50, integer: true }));
  set('maxOutputTokens', (r, n) => readNumber(r, n, { min: 256, max: 200_000, integer: true }));
  set('keepSessions', (r, n) => readNumber(r, n, { min: 1, max: 100_000, integer: true }));
  set('toolCheckTimeoutMs', (r, n) => readNumber(r, n, { min: 1_000, max: 600_000, integer: true }));
  set('mcpConnectTimeoutMs', (r, n) => readNumber(r, n, { min: 100, max: 600_000, integer: true }));
  set('streamIdleMs', (r, n) => readNumber(r, n, { min: 100, max: 600_000, integer: true }));
  set('webBacklogChars', (r, n) => readNumber(r, n, { min: 1_000, max: 10_000_000, integer: true }));

  return Object.freeze(out);
}
