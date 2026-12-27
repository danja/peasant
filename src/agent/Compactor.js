// Making a long conversation short enough to send again.
//
// It summarises the older half and keeps the recent exchange verbatim, because
// the recent exchange is what the model is actually working from and a summary
// of it would lose exactly the detail in use.
//
// Two rules it must not break:
//
//   - the system message survives untouched; it is the instructions
//   - an assistant message carrying tool calls and the tool messages answering
//     it are one unit, and cutting between them produces a conversation
//     providers reject
//
// ContextBudget.split does the second. This does the asking.

import { Conversation } from './Conversation.js';
import { ContextBudget, DROPPED, isRequest, NOTES } from './ContextBudget.js';
import { elide, elisionOrder, shortenArguments } from './elide.js';
import { DEFAULTS } from '../config/preferences.js';

// The word limit is scaled to what is being replaced, not fixed.
//
// A fixed "400 words" produced summaries larger than the conversation they
// replaced -- 449 tokens became 614, three times in one session -- because a
// model writes to the length it is asked for, not the length of its input.
// Roughly a third of the original is enough to be useful and small enough to
// be worth doing.
function instruction(words) {
  return [
    'Summarise the conversation so far for your own later reference.',
    '',
    'Include: what the user asked for, what has been done, what was learned about',
    'the code (file paths, function names, decisions), and what is still outstanding.',
    'Treat connection errors as temporary. Preserve uncertain writes for inspection.',
    'Omit: pleasantries, tool output that has been superseded, anything already',
    'reflected in the files.',
    '',
    'Tool results are shortened here, and the latest messages are left out because',
    'they are kept as they are. So do not report something as unread, missing or not',
    'done only because you cannot see it.',
    '',
    'Write it as notes, not prose. Be specific about paths and names -- they are',
    `what makes the summary usable. Use at most ${words} words; fewer is better.`,
  ].join('\n');
}

// Asked at the end of the conversation itself, where the model can still see
// everything it read. The summary above works from a transcript holding only the
// first lines of each result, so what was learned from one is lost unless the
// model happened to say it. Measured: a task needing ten documents, in a window
// that holds five, was finished 4 times in 11 without this.
function notesInstruction(words) {
  return [
    'Pause the task. The conversation above is about to be removed to free space, and',
    'these notes are all you will have of it. Do not call any tool; reply with the',
    'notes only.',
    '',
    'Write down what you need so that nothing has to be read again:',
    '- from each file or result: the facts the task depends on, with exact values,',
    '  names, signatures and conditions. Write the fact itself, not where to find it.',
    '- everything still needed from any earlier notes above, copied in full.',
    '- what has been done, which files were changed and how, and the next step.',
    '',
    'Leave out whatever has no bearing on the task.',
    `Use at most ${words} words.`,
  ].join('\n');
}

// Words per token, roughly, for turning a token budget into a word budget.
const WORDS_PER_TOKEN = 0.75;

// How far past the word limit a summary may run before it is cut off. Notes
// are full of paths, which cost several tokens a word, and a model that
// reasons first spends from the same allowance.
const SUMMARY_SLACK = 3;

// Bounds on the length asked for in notes. Beyond the upper one a slow local
// model spends longer writing them than it saves.
const NOTES_WORDS = Object.freeze({ min: 60, max: 1000 });

export class Compactor {
  #router;
  #estimator;
  #keepRecent;
  #afterCompact;

  constructor({ router, estimator, keepRecent = DEFAULTS.keepRecent, afterCompact = null }) {
    this.#afterCompact = afterCompact;
    this.#router = router;
    this.#estimator = estimator;
    this.#keepRecent = keepRecent;
  }

  // Returns a new Conversation, or the original when there is nothing worth
  // compacting. Never throws on a failed summary: not compacting is a worse
  // conversation, while losing it is a worse afternoon.
  //
  // Two affordability questions, and they are not the same one:
  //
  //   canAfford  -- could the *summary request* be sent? It carries the old
  //                 transcript and no tools.
  //   targetFits -- would the *compacted conversation* be sendable? It carries
  //                 the tool schemas, which are the largest single item.
  //
  // Conflating them stopped the mechanical fallback too early: it declared
  // success at a size that still could not be sent, because it had not counted
  // the 738 tokens of tool schemas that go out with every real request.
  //
  // And `reached` says whether some messages are as small as they should be made,
  // which is well below what fits. Without it, as for /compact, the recent
  // messages are counted instead of weighed.
  //
  // The first exists because of a deadlock this design walked straight into:
  // the summary is itself a request, and the moment the conversation is most
  // over budget is exactly the moment a summary cannot be sent either. So when
  // the summary is unaffordable -- or fails, or comes back empty -- there is a
  // mechanical fallback that costs nothing and always makes progress.
  async compact(conversation, options = {}) {
    const outcome = await this.#compact(conversation, options);
    if (outcome.compacted) await this.#afterCompact?.(options.signal);
    return outcome;
  }

  async #compact(conversation, { signal, keepRecent = this.#keepRecent, canAfford = null, targetFits = null, reached = null, notes = null } = {}) {
    const messages = conversation.messages;
    const { system, older, request, recent } = ContextBudget.split(messages, { keepRecent, within: reached });

    const before = this.#estimator.estimate({ messages });
    const fits = !targetFits || targetFits(messages);

    if (older.length === 0) {
      // "Nothing old enough to summarise" is not the same as "nothing to do".
      //
      // Three file reads make a four-message conversation that does not fit,
      // and none of it is old: `split` keeps the last six messages, so `older`
      // is empty and there is no transcript to summarise. Returning here meant
      // the request went out anyway, the router refused it, and the user
      // retried into exactly the same state for ever. Eliding the tool results
      // is still available, and it is what actually helps.
      if (fits) {
        return { conversation, compacted: false, quiet: true, reason: 'nothing old enough to summarise' };
      }
      return this.#mechanical(conversation, {
        system, body: recent, before, targetFits, reached,
        why: 'the conversation does not fit and none of it is old enough to summarise',
      });
    }
    const mechanical = (why) => this.#mechanical(conversation, {
      system, body: messages.slice(system.length), before, why, targetFits, reached,
    });

    if (notes) {
      const noted = await this.#withNotes(conversation, { notes, system, keepRecent, before, targetFits, reached, signal });
      if (noted) return noted;
    }

    // Old tool results are most of what a session holds, and a summary would see
    // only their first lines anyway. If shortening them is enough, nothing the
    // user or the model said is lost, and no request is spent. What the results
    // *said* is lost, which is why notes come first where they are affordable.
    if (reached) {
      const body = messages.slice(system.length);
      const shortened = shortenUntil(body, (m) => reached([...system, ...m]));
      if (reached([...system, ...shortened])) {
        return this.#result(conversation, [...system, ...shortened], {
          before, why: 'older tool results were shortened', changed: countChanged(body, shortened),
        });
      }
    }

    const transcript = renderTranscript(older);
    if (canAfford && !canAfford([{ role: 'user', content: transcript }])) {
      return mechanical('the summary request would not fit the budget either');
    }

    // A third of what is being replaced, floored so a summary is still worth
    // having and capped so it never becomes the largest thing in the request.
    const olderTokens = this.#estimator.estimate({ messages: older });
    const words = Math.max(60, Math.min(400, Math.round(olderTokens * WORDS_PER_TOKEN / 3)));

    let summary;
    try {
      summary = await this.#summarise(transcript, words, { signal, localOnly: conversation.localOnly });
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      return mechanical(`summary failed: ${e.message}`);
    }

    if (!summary || summary.trim() === '') {
      return mechanical('the model returned an empty summary');
    }

    const rebuilt = rebuild(conversation, { system, notes: summary, request, recent });
    const after = this.#estimator.estimate({ messages: rebuilt.messages });

    // A summary longer than what it replaced is worse than no compaction at
    // all, and it happened: three short messages became a four-hundred-word set
    // of notes and the conversation grew from 1,248 tokens to 1,358. The model
    // writes to the length it was asked for, not to the length of its input.
    if (after >= before) {
      return mechanical(`the summary was larger than what it replaced (${before} -> ${after})`);
    }

    const outcome = {
      conversation: rebuilt,
      compacted: true,
      before,
      after,
      saved: before - after,
      summarised: older.length,
    };
    if (!targetFits || targetFits(rebuilt.messages)) return outcome;

    // What was kept is itself too big: a handful of file reads can be.
    const shorter = this.#mechanical(rebuilt, {
      system, body: rebuilt.messages.slice(system.length), before, targetFits, reached,
      why: 'the recent messages alone did not fit',
    });
    return shorter.compacted ? { ...shorter, summarised: older.length } : outcome;
  }

  // Compaction from notes the model writes with everything still in view. null
  // when that did not work out, and the caller goes on to the other ways.
  async #withNotes(conversation, { notes, system, keepRecent, before, targetFits, reached, signal }) {
    const messages = conversation.messages;
    const words = Math.round(Math.min(NOTES_WORDS.max, Math.max(NOTES_WORDS.min, notes.keepTokens * WORDS_PER_TOKEN)));
    const ask = { role: 'user', content: notesInstruction(words) };

    // The last exchange is kept whatever happens, so when everything does not
    // fit it is the one to leave out. Both are beginnings of what was last sent,
    // which is what lets a server reuse its work.
    const lastExchange = ContextBudget.exchangeStart(messages, messages.length - 1);
    const seen = [messages, messages.slice(0, lastExchange)]
      .map((m) => [...m, ask])
      .find((m) => m.length > system.length + 1 && notes.fits(m));
    if (!seen) return null;

    let text;
    try {
      text = await this.#collect({
        messages: seen,
        // Not wanted, but a request without them begins differently and none of
        // it could be reused.
        tools: notes.tools,
        maxTokens: Math.min(notes.replyTokens, Math.ceil(words / WORDS_PER_TOKEN) * SUMMARY_SLACK),
        signal,
        localOnly: conversation.localOnly,
      }, notes.size(seen));
    } catch (e) {
      if (e?.name === 'AbortError' || signal?.aborted) throw e;
      return null;
    }
    if (text.trim() === '') return null;

    const within = reached && ((m) => reached([...m, { role: 'user', content: text }]));
    const { older, request, recent } = ContextBudget.split(messages, { keepRecent, within });
    if (older.length === 0) return null;
    const rebuilt = rebuild(conversation, { system, notes: text, request, recent });
    const after = this.#estimator.estimate({ messages: rebuilt.messages });
    if (after >= before || (targetFits && !targetFits(rebuilt.messages))) return null;
    return { conversation: rebuilt, compacted: true, before, after, saved: before - after, summarised: older.length };
  }

  // Compaction with no model call: deterministic, free, and always available.
  //
  // Two stages, in order of what they cost the conversation:
  //
  //   1. Elide tool results, and long values inside tool calls. They are the
  //      bulkiest thing in a coding session and the most superseded -- a file
  //      read four turns ago has usually been edited since -- and the first
  //      line carries the gist.
  //   2. Drop the oldest exchanges outright, saying how many. Worse, but it
  //      always makes progress, and a conversation that cannot be sent at all
  //      is worth less than a shortened one.
  #mechanical(conversation, { system, body, before, why, targetFits, reached }) {
    const affordable = (messages) => !targetFits || targetFits(messages);

    // Stage 1: everything but the last exchange, oldest first, down to the goal
    // where there is one. Then the last exchange too, but only as far as it must:
    // the message that makes a conversation unsendable is often the one just
    // read, and one the model has not seen yet will only be asked for again.
    const elided = shortenUntil(body, (m) => reached !== null && reached([...system, ...m]));
    for (let i = ContextBudget.exchangeStart(elided, elided.length - 1); i < elided.length; i++) {
      if (affordable([...system, ...elided])) break;
      elided[i] = elide(elided[i]);
    }
    const altered = countChanged(body, elided);

    // Stage 2: drop from the front until it fits, one exchange at a time.
    //
    // This deliberately cuts into the recent window once the older messages are
    // gone. The alternative is refusing to compact at all in exactly the case
    // that needs it: on a small budget the tool schemas can cost more than the
    // whole recent window, and then keeping six messages is not a policy but a
    // guarantee of failure.
    //
    // What the user last asked for is never dropped while it is unanswered:
    // without it there is no task. The last exchange goes only when nothing
    // else is left to go. Starting the task again beats being unable to.
    const last = elided.at(-1);
    const answered = last.role === 'assistant' && !last.tool_calls;
    const asked = answered ? -1 : elided.findLastIndex(isRequest);
    const request = asked === -1 ? [] : [elided[asked]];
    let earlier = asked === -1 ? [] : elided.slice(0, asked);
    let since = elided.slice(asked + 1);
    let dropped = 0;

    const assemble = () => [
      ...system,
      ...(dropped > 0
        ? [{ role: 'user', content: `[${dropped} ${DROPPED}]` }]
        : []),
      ...earlier, ...request, ...since,
    ];

    while (!affordable(assemble())) {
      const from = earlier.length > 0 ? earlier : since;
      const step = ContextBudget.safeBoundary(from, 1);
      if (from === since && step >= since.length) {
        if (request.length > 0 && affordable([...system, ...request])) {
          dropped += since.length;
          since = [];
        }
        break;
      }
      dropped += step;
      if (from === earlier) earlier = earlier.slice(step);
      else since = since.slice(step);
    }

    return this.#result(conversation, assemble(), { before, why, changed: dropped + altered });
  }

  #result(conversation, messages, { before, why, changed }) {
    const rebuilt = Conversation.fromJSON(messages, { localOnly: conversation.localOnly });
    const after = this.#estimator.estimate({ messages: rebuilt.messages });

    if (after >= before) {
      return { conversation, compacted: false, reason: `${why}, and there was nothing left to remove` };
    }
    return {
      conversation: rebuilt,
      compacted: true,
      mechanical: true,
      reason: why,
      before,
      after,
      saved: before - after,
      summarised: changed,
    };
  }

  async #summarise(transcript, words, { signal, localOnly }) {
    // The summary request carries no tools: they are the largest single item in
    // a normal request, measured at 738 tokens, and a summary has no use for
    // them.
    return this.#collect({
      messages: [
        { role: 'user', content: `${instruction(words)}\n\n---\n\n${transcript}` },
      ],
      maxTokens: Math.ceil(words / WORDS_PER_TOKEN) * SUMMARY_SLACK,
      signal,
      localOnly,
    }, this.#estimator.estimate({ messages: [{ role: 'user', content: transcript }] }));
  }

  async #collect(request, estimatedTokens) {
    let content = '';
    let cutOff = false;
    for await (const ev of this.#router.stream({ ...request, temperature: 0 }, { estimatedTokens })) {
      if (ev.type !== 'done') continue;
      content = ev.result.content;
      cutOff = ev.result.finishReason === 'length';
    }
    if (!cutOff) return content;
    // Up to the last whole line: half a path reads as a real one.
    const whole = content.slice(0, Math.max(0, content.lastIndexOf('\n')));
    return whole.trim() === '' ? '' : `${whole}\n[these notes were cut short]`;
  }
}

// A request still being worked on goes before the notes. After them it reads as
// a new one, and a model with every document already in its notes was seen to
// start reading them again because the request said to.
//
// Otherwise the notes come first, with an acknowledgement when a user message
// follows, to keep turns alternating.
function rebuild(conversation, { system, notes, request, recent }) {
  const middle = request.length > 0
    ? [...request, {
      role: 'user',
      content: `${NOTES}. The task above is under way: carry on from here, and do not repeat what these say is done.\n\n${notes}`,
    }]
    : [
      { role: 'user', content: `${NOTES}:\n\n${notes}` },
      ...(recent[0].role === 'user' ? [{ role: 'assistant', content: 'Understood. Continuing from those notes.' }] : []),
    ];
  return Conversation.fromJSON([...system, ...middle, ...recent], { localOnly: conversation.localOnly });
}

// Shortens one message at a time until `enough` says to stop, never touching the
// last exchange.
function shortenUntil(body, enough) {
  const out = [...body];
  for (const i of elisionOrder(body, ContextBudget.exchangeStart(body, body.length - 1))) {
    if (enough(out)) break;
    out[i] = elide(out[i]);
  }
  return out;
}

const countChanged = (before, after) => after.filter((m, i) => JSON.stringify(m) !== JSON.stringify(before[i])).length;

function renderTranscript(messages) {
  return messages.map(render).filter(Boolean).join('\n\n');
}

// Tool results are often long and mostly superseded, so they go in heavily
// abbreviated: what was called and roughly what came back.
function render(message) {
  switch (message.role) {
    case 'user':
      return `User: ${message.content}`;
    case 'assistant': {
      const calls = (message.tool_calls ?? [])
        .map((c) => `${c.function.name}(${shortenArguments(c.function.arguments)})`)
        .join(', ');
      const said = message.content ? `Assistant: ${message.content}` : '';
      return [said, calls ? `Assistant called: ${calls}` : ''].filter(Boolean).join('\n');
    }
    case 'tool': {
      const text = String(message.content ?? '');
      const head = text.split('\n').slice(0, 3).join('\n');
      return `Result: ${head}${text.length > head.length ? ' ...' : ''}`;
    }
    default:
      return '';
  }
}
