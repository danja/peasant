// How much may be sent, and when the conversation has to be cut down.
//
// The usual assumption in a harness is that the context window is the
// constraint. On these tiers it is not: Groq allows 8,000 tokens a *minute*
// against a window many times that, so the binding limit is the rate limit, and
// a conversation that fits the window perfectly can still be unsendable.
//
// So the budget is the smaller of what the model can hold and what the provider
// will currently pass, and neither number is written down here -- the window
// comes from the model catalogue where a provider publishes one, and the rate
// limit from `x-ratelimit-*` headers.

import { estimateRequest } from './TokenEstimator.js';
import { DEFAULTS } from '../config/preferences.js';

// Declared once, in src/config/preferences.js, with the reason for its value.
const KEEP_RECENT = DEFAULTS.keepRecent;

// How much of a compacted conversation may be notes. The rest is for the latest
// steps, which are worth more word for word.
const NOTES_SHARE = 0.25;

// How a message peasant wrote in the user's place begins. They have to be told
// apart from the user's own words, which are what must survive compaction.
export const NOTES = 'Notes from earlier in this session';
export const DROPPED = 'earlier messages dropped to fit the token budget';

const isRequest = (m) => m.role === 'user' && !String(m.content).startsWith(NOTES) && !String(m.content).includes(DROPPED);

export class ContextBudget {
  #estimator;
  #compactAt;
  #replyReserve;
  #compactTo;
  #measured = null; // the last request a provider counted for us
  #refused = new Map(); // provider name -> smallest request it called too large

  constructor({ estimator, compactAt = DEFAULTS.compactAt, replyReserve = DEFAULTS.replyReserve, compactTo = DEFAULTS.compactTo }) {
    this.#estimator = estimator;
    this.#compactAt = compactAt;
    this.#replyReserve = replyReserve;
    this.#compactTo = compactTo;
  }

  // A provider said a request of about this size was too large. For one that
  // publishes no window this is the only way to learn there is a ceiling.
  noteRefusal(name, estimate) {
    this.#refused.set(name, Math.min(estimate, this.#refused.get(name) ?? Infinity));
  }

  // The most the model can hold, request and reply together, as far as known.
  #windowFor(client) {
    const window = Math.min(client.contextWindow ?? Infinity, this.#refused.get(client.name) ?? Infinity);
    return window === Infinity ? null : window;
  }

  // What one request to this client may cost. null means nothing is known yet,
  // which is not the same as nothing being available.
  limitFor(client) {
    const window = this.#windowFor(client);
    const rate = client.limiter.state.tokens.limit ?? null;

    if (window === null && rate === null) return null;
    if (window === null) return rate;
    if (rate === null) return window;
    return Math.min(window, rate);
  }

  // What the request itself may use. The reply comes out of the same window,
  // the model's reasoning included, so a request that fills it leaves nothing
  // to answer with.
  roomFor(client) {
    const limit = this.limitFor(client);
    const window = this.#windowFor(client);
    return window === null ? limit : Math.min(limit, Math.floor(window * (1 - this.#replyReserve)));
  }

  // What the compactor needs to ask for notes from the whole conversation, or
  // null when that is not affordable.
  //
  // Only where the window is what binds. There, resending everything costs
  // nothing that is counted, and a local server has already processed it. Where
  // tokens a minute bind it would spend most of a minute's budget on itself.
  notesFor(conversation, tools, client) {
    const window = this.#windowFor(client);
    if (window === null || this.limitFor(client) !== window) return null;
    const size = this.sizer(conversation, tools);
    const room = this.roomFor(client);
    return {
      tools,
      size,
      fits: (messages) => size(messages) <= room,
      // The notes come out of the reserve while being written, and out of the
      // goal ever after.
      replyTokens: Math.floor(window - room),
      keepTokens: Math.floor(this.goalFor(client) * NOTES_SHARE),
    };
  }

  // Accepts a Conversation or anything with a `messages` array, so a
  // hypothetical request can be costed before it is built.
  estimate(conversation, tools) {
    const messages = conversation.messages ?? [];
    const known = this.#measurementOf(conversation, tools);
    if (known === null) return this.#estimator.estimate({ messages, tools });
    // Only what was added since is a guess.
    const added = messages.slice(known.length);
    if (added.length === 0) return known.actual;
    const extra = estimateRequest({ messages: added }) - estimateRequest();
    return known.actual + Math.ceil(extra * known.scale);
  }

  // What a request really cost, from the provider's own count of it. Every
  // reply carries this, and it is exact where the estimate was measured at 1.8
  // times the truth on a local model.
  measured(conversation, tools, actual) {
    if (!Number.isFinite(actual) || actual <= 0) return;
    const messages = conversation.messages;
    const scale = actual / estimateRequest({ messages, tools });
    // The estimator's own bounds: beyond them the count is of something else.
    if (scale < 0.5 || scale > 2) return;
    this.#measured = { conversation, length: messages.length, tools: JSON.stringify(tools), actual, scale };
  }

  // A conversation only ever grows, so the same object with the same tools still
  // begins with what was counted. Compaction makes a new object.
  #measurementOf(conversation, tools) {
    const m = this.#measured;
    return m !== null && m.conversation === conversation && m.tools === JSON.stringify(tools) ? m : null;
  }

  // Costs messages that might replace this conversation's, at the rate this
  // conversation was found to cost.
  sizer(conversation, tools) {
    const known = this.#measurementOf(conversation, tools);
    return known === null
      ? (messages) => this.#estimator.estimate({ messages, tools })
      : (messages) => Math.ceil(estimateRequest({ messages, tools }) * known.scale);
  }

  // Would this request fit? `null` for unknown is deliberately *not* treated as
  // "no": refusing to send anything to a provider that has told us nothing
  // would make an unprobed provider permanently useless.
  fits(conversation, tools, client) {
    const limit = this.roomFor(client);
    if (limit === null) return { fits: true, estimate: this.estimate(conversation, tools), limit: null };
    const estimate = this.estimate(conversation, tools);
    return { fits: estimate <= limit, estimate, limit };
  }

  // Compaction is triggered on a fraction of the limit rather than a fixed
  // number of tokens, because the limit differs by provider and is discovered
  // at runtime.
  shouldCompact(conversation, tools, client) {
    const trigger = this.triggerFor(client);
    return trigger !== null && this.estimate(conversation, tools) > trigger;
  }

  triggerFor(client) {
    const limit = this.limitFor(client);
    return limit === null ? null : Math.min(limit * this.#compactAt, this.roomFor(client));
  }

  // How small to make it once started. Well below the trigger, because changing
  // anything already sent makes a local server process the whole conversation
  // again: 12.8 seconds against 0.3 when measured. Once, deeply, beats a little
  // every turn.
  goalFor(client) {
    const trigger = this.triggerFor(client);
    return trigger === null ? null : trigger * this.#compactTo;
  }

  // Where a conversation can be cut without breaking it.
  //
  // An assistant message carrying tool calls and the tool messages answering it
  // are one unit. A cut may fall before the call, which keeps the unit whole,
  // but never between the two: that leaves an answer to nothing, and providers
  // reject it. So the boundary walks forward past any answers.
  static safeBoundary(messages, from) {
    let i = Math.max(0, from);
    while (i < messages.length && messages[i].role === 'tool') i++;
    return Math.min(i, messages.length);
  }

  // Where the exchange holding this message begins. Backwards, not forwards: one
  // reply can make many calls, and walking past their answers could leave
  // nothing to keep.
  static exchangeStart(messages, index) {
    let i = Math.max(0, index);
    while (i > 0 && messages[i].role === 'tool') i--;
    return i;
  }

  // Splits a conversation into the part to summarise and the part to keep.
  // The system message is never summarised: it is the instructions.
  //
  // `request` is what the user last asked for, when it is old enough to be in
  // the part summarised. In one long task it always is, and it has to survive
  // word for word: notes about a request are not the request.
  //
  // How much is recent is a matter of size where `within` can say whether some
  // messages are small enough, and a count otherwise: six messages can be two
  // hundred tokens or twenty thousand. The last exchange is always kept.
  static split(messages, { keepRecent = KEEP_RECENT, within = null } = {}) {
    const system = messages[0]?.role === 'system' ? [messages[0]] : [];
    const rest = messages.slice(system.length);

    let boundary = ContextBudget.exchangeStart(rest, within ? rest.length - 1 : rest.length - keepRecent);
    while (within && boundary > 0) {
      const earlier = ContextBudget.exchangeStart(rest, boundary - 1);
      if (!within([...system, ...rest.slice(earlier)])) break;
      boundary = earlier;
    }
    if (boundary === 0) return { system, older: [], request: [], recent: rest };

    const older = rest.slice(0, boundary);
    const recent = rest.slice(boundary);
    const request = recent.some(isRequest) ? [] : older.filter(isRequest).slice(-1);

    // Already as short as this makes it, so there is nothing to summarise.
    if (older.length === request.length) return { system, older: [], request: [], recent: rest };
    return { system, older, request, recent };
  }
}

export { KEEP_RECENT, isRequest };
