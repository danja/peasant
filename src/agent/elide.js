// Shortening what is already in a conversation, and recognising the result.
//
// The mark matters as much as the shortening. A model sees its own earlier
// calls as examples, so one that finds "[9000 characters elided ...]" as the
// content of a file it wrote may write exactly that next time. `isElided` is
// what lets the loop refuse to put it on disk.

const MARK = /\[\d+ characters elided by compaction\]/;
const mark = (n) => `[${n} characters elided by compaction]`;

// Strings inside a call's arguments at least this long are shortened. Below it
// the mark would save next to nothing.
const LONG_ARGUMENT = 200;
const HEAD = 80;

export const isElided = (text) => MARK.test(text);

// Keeps the first line, which is the gist, and says how much went.
export function elideToolResult(message) {
  if (message.role !== 'tool') return message;
  const text = String(message.content ?? '');
  const head = text.split('\n')[0];
  if (isElided(text.slice(head.length)) || text.length <= head.length + 40) return message;
  return { ...message, content: `${head}\n${mark(text.length - head.length)}` };
}

// A `write` call holds the whole file it wrote, for the rest of the session.
//
// A call carrying a provider's own field is left alone: Gemini signs its calls,
// and nothing says the signature survives the arguments being changed.
export function elideCalls(message) {
  if (!message.tool_calls) return message;
  return {
    ...message,
    tool_calls: message.tool_calls.map((call) => {
      const own = Object.keys(call).every((k) => ['id', 'type', 'function'].includes(k));
      if (!own) return call;
      return { ...call, function: { ...call.function, arguments: shortenArguments(call.function.arguments) } };
    }),
  };
}

export const elide = (message) => elideCalls(elideToolResult(message));

// The result has to stay valid JSON: some providers parse it.
export function shortenArguments(json) {
  const text = String(json ?? '');
  if (text.length < LONG_ARGUMENT) return text;
  try {
    return JSON.stringify(JSON.parse(text, (_, value) => (
      typeof value === 'string' && value.length >= LONG_ARGUMENT && !isElided(value)
        ? `${value.split('\n')[0].slice(0, HEAD)} ${mark(value.length)}`
        : value
    )));
  } catch {
    // Cut off partway, so there are no fields to shorten one by one.
    return JSON.stringify({ incomplete: mark(text.length) });
  }
}

// Which of the first `end` messages to shorten, in what order: reads of a file
// that was since changed or read again the same way, then the oldest first.
export function elisionOrder(messages, end) {
  const calls = new Map();
  for (const m of messages) for (const c of m.tool_calls ?? []) calls.set(c.id, c.function);

  const changed = new Set(); // paths written or edited later than here
  const reread = new Set(); // reads repeated later than here
  const stale = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const call = calls.get(messages[i].tool_call_id);
    if (!call) continue;
    const path = pathOf(call.arguments);
    if (call.name === 'write' || call.name === 'edit') changed.add(path);
    if (call.name !== 'read') continue;
    if (i < end && (changed.has(path) || reread.has(call.arguments))) stale.unshift(i);
    reread.add(call.arguments);
  }
  const first = new Set(stale);
  return [...stale, ...messages.slice(0, end).keys()].filter((i, at) => at < stale.length || !first.has(i));
}

function pathOf(json) {
  try { return JSON.parse(json).path; } catch { return undefined; }
}
