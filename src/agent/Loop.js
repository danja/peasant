// The agent turn loop: ask, stream, run the tools it asked for, ask again.
//
// Everything it reports goes out as an event rather than to the terminal, so
// the same loop drives the interactive session, a non-interactive run and the
// tests without any of them being a special case.

import { Conversation } from './Conversation.js';
import { specs } from '../tools/registry.js';
import { ToolError } from '../tools/Tool.js';
import { DECISION } from '../permission/Policy.js';
import { isElided } from './elide.js';
import { Progress, REFUSED, mustAsk, questionFor, readReply, reminder } from './progress.js';

import { DEFAULTS } from '../config/preferences.js';

export class Loop {
  #router;
  #tools;
  #prepareTools;
  #policy;
  #prompt;
  #root;
  #maxTurns;
  #remindAfter;
  #askAfter;
  #maxToolResultChars;
  #budget;
  #compactor;
  #estimator;

  constructor({ router, tools, prepareTools, policy, prompt, root, maxTurns = DEFAULTS.maxTurns, remindAfter = DEFAULTS.remindAfter, askAfter = DEFAULTS.askAfter, maxToolResultChars = DEFAULTS.maxToolResultChars, budget = null, compactor = null, estimator = null }) {
    this.#router = router;
    this.#tools = tools;
    this.#prepareTools = prepareTools;
    this.#policy = policy;
    this.#prompt = prompt;
    this.#root = root;
    this.#maxTurns = maxTurns;
    this.#remindAfter = remindAfter;
    this.#askAfter = askAfter;
    this.#maxToolResultChars = maxToolResultChars;
    this.#budget = budget;
    this.#compactor = compactor;
    this.#estimator = estimator;
  }

  get maxTurns() { return this.#maxTurns; }

  // Takes effect on the next run, or the next turn of one under way.
  set maxTurns(n) { this.#maxTurns = n; }

  #tool(name) {
    return this.#tools.find((t) => t.name === name) ?? null;
  }

  // Yields:
  //   provider | text | reasoning | usage   -- passed through from the provider
  //   tool-start  { name, args }
  //   tool-result { name, ok, content }
  //   turn        { n }
  //   searching   { turns, asking }           -- turns that only looked, and what was done about it
  //   done        { reason, turns }           -- with `question` when the reason is 'question'
  async *run(conversation, { signal, estimatedTokens = 2000 } = {}) {
    const latest = conversation.messages.at(-1);
    if (latest?.role === 'user') await this.#prepareTools?.(latest.content, signal);
    let current = conversation;
    let emptyReplies = 0;

    // With nothing but reading tools, reading is the task.
    const canAct = this.#tools.some((t) => t.mutates);
    const progress = new Progress();
    let reminded = false;
    // Not cleared by progress: the model was told how to ask, and may do so later.
    let told = false;
    let asking = false;
    let refusedTurns = 0;

    for (let turn = 1; turn <= this.#maxTurns; turn++) {
      yield { type: 'turn', n: turn };
      const toolSpecs = specs(this.#tools);

      // Compact *before* asking, not after a refusal: a request that does not
      // fit costs a round trip and, on a free tier, possibly a cooldown.
      if (this.#budget && this.#compactor) {
        const client = this.#router.eligible({ localOnly: current.localOnly })[0];
        if (client && this.#budget.shouldCompact(current, toolSpecs, client)) {
          current = yield* this.#compact(current, toolSpecs, client, signal);
        }
      }

      let result = null;
      let recovered = false;
      while (result === null) {
        const predicted = this.#budget
          ? this.#budget.estimate(current, toolSpecs)
          : estimatedTokens;
        try {
          for await (const ev of this.#router.stream(
            { messages: current.messages, tools: toolSpecs, signal, localOnly: current.localOnly },
            { estimatedTokens: predicted },
          )) {
            if (ev.type === 'done') { result = ev.result; break; }
            if (ev.type === 'usage') {
              // Every response says exactly how wrong the estimate was. Ignoring
              // that would be choosing to stay wrong.
              const actual = ev.usage.prompt_tokens;
              this.#estimator?.observe({
                predicted: this.#estimator.estimate({ messages: current.messages, tools: toolSpecs }), actual,
              });
              this.#budget?.measured(current, toolSpecs, actual);
            }
            yield ev;
          }
        } catch (e) {
          // Too large for everyone who was asked. The estimate was wrong or the
          // window unknown, and either way the refusal says where the ceiling
          // is. Once only: if a shorter conversation is refused too, something
          // else is the matter and the user should see what.
          const refusals = (e.attempts ?? []).filter((x) => x.tooLarge);
          if (recovered || refusals.length === 0 || !this.#budget || !this.#compactor) throw e;
          recovered = true;
          for (const { provider } of refusals) this.#budget.noteRefusal(provider, predicted);

          const client = this.#router.eligible({ localOnly: current.localOnly })[0];
          const shorter = client ? yield* this.#compact(current, toolSpecs, client, signal) : current;
          if (shorter === current) throw e;
          current = shorter;
        }
      }

      // The window ran out, or the provider's own ceiling was reached.
      const cutOff = result.finishReason === 'length';

      // A model that says nothing has not taken a turn. Recording it would
      // poison the conversation for good; ignoring it silently would look like
      // the harness hanging. So: say so, and try once more -- an empty reply is
      // usually a model spending its whole completion on reasoning, and the
      // second attempt generally lands.
      if (result.content === '' && result.toolCalls.length === 0) {
        emptyReplies++;
        yield { type: 'empty-reply', attempt: emptyReplies, provider: result.provider };
        if (emptyReplies <= 1) continue;
        yield { type: 'done', reason: 'the model replied with nothing', turns: turn, result, conversation: current };
        return;
      }
      emptyReplies = 0;

      current.assistant({ content: result.content, toolCalls: result.toolCalls });

      if (result.toolCalls.length === 0) {
        if (!cutOff && told) {
          const { question, text } = readReply(result.content, { asking });
          yield {
            type: 'done', reason: question ? 'question' : 'finished', turns: turn, conversation: current,
            result: { ...result, content: text }, ...(question ? { question: text } : {}),
          };
          return;
        }
        // Half an answer is not a finished task, however much of it there is.
        yield {
          type: 'done', reason: cutOff ? 'cut off' : 'finished', turns: turn, result, conversation: current,
        };
        return;
      }

      // Every pending call must be answered, including the ones that failed --
      // an unanswered call leaves the conversation in a state some providers
      // reject outright and others quietly mishandle.
      const did = [];
      let refused = 0;
      for (const [i, call] of result.toolCalls.entries()) {
        yield { type: 'tool-start', name: call.name, args: call.args };
        const tool = this.#tool(call.name);
        const refuse = asking && Progress.isLook(tool, call.args);
        if (refuse) refused++;
        const { ok, content, localOnly } = refuse
          ? { ok: false, content: `Error: ${REFUSED}` }
          : await this.#runOne(call, signal, { cutOff });
        did.push({ tool, args: call.args, ok, content });
        if (localOnly && !current.localOnly) {
          current.restrict();
          yield { type: 'local-only', name: call.name };
        }
        // The last result carries what the model has to be told, if anything.
        let note = '';
        if (i === result.toolCalls.length - 1 && canAct) {
          const looking = progress.turn(did);
          if (looking === 0) {
            reminded = false;
            asking = false;
            refusedTurns = 0;
          } else if (!asking && this.#askAfter > 0 && looking >= this.#askAfter) {
            asking = true;
            told = true;
            note = mustAsk(looking);
          } else if (!asking && !reminded && this.#remindAfter > 0 && looking >= this.#remindAfter) {
            reminded = true;
            told = true;
            note = reminder(looking);
          }
        }
        current.toolResult(call.id, content + note);
        yield { type: 'tool-result', name: call.name, ok, content };
        if (note !== '') yield { type: 'searching', turns: progress.turns, asking };
      }

      // Told twice, and still searching: the question is asked for it.
      if (refused > 0 && asking && ++refusedTurns >= 2) {
        const question = questionFor(progress.looked);
        yield { type: 'text', delta: question };
        yield { type: 'done', reason: 'question', turns: turn, question, conversation: current };
        return;
      }
    }

    yield { type: 'done', reason: 'turn limit', turns: this.#maxTurns, conversation: current };
  }

  // Returns the conversation to carry on with: a shorter one, or the same one
  // when there was nothing to gain.
  async *#compact(conversation, toolSpecs, client, signal) {
    const before = this.#budget.estimate(conversation, toolSpecs);
    const size = this.#budget.sizer(conversation, toolSpecs);
    const room = this.#budget.roomFor(client);
    const goal = this.#budget.goalFor(client);
    const outcome = await this.#compactor.compact(conversation, {
      signal,
      // The summary is itself a request, and carries no tools. Without this the
      // compactor tries to send one at exactly the moment nothing can be sent.
      canAfford: (messages) => this.#budget.fits({ messages }, [], client).fits,
      // What the compacted conversation has to fit inside: the real request,
      // tool schemas included.
      targetFits: (messages) => room === null || size(messages) <= room,
      reached: goal === null ? null : (messages) => size(messages) <= goal,
      notes: this.#budget.notesFor(conversation, toolSpecs, client),
    });
    if (outcome.compacted) {
      yield {
        type: 'compacted',
        conversation: outcome.conversation,
        before,
        after: size(outcome.conversation.messages),
        summarised: outcome.summarised,
        mechanical: Boolean(outcome.mechanical),
        reason: outcome.reason ?? null,
      };
    } else if (!outcome.quiet) {
      yield { type: 'compact-skipped', reason: outcome.reason };
    }
    return outcome.conversation;
  }

  // Returns { ok, content }. Content always goes back to the model, including
  // every failure: a model told what went wrong usually fixes it, and a model
  // told nothing repeats it.
  async #runOne(call, signal, { cutOff = false } = {}) {
    signal?.throwIfAborted();
    const fail = (message) => ({ ok: false, content: `Error: ${message}` });

    if (!call.valid) {
      // Told to send the same thing again, it would run out of room again.
      if (cutOff) {
        return fail('your reply ran out of room before this call was complete, so nothing was run. '
          + 'Do it in smaller steps: write a short file first, then add to it with edit.');
      }
      // The arguments were not JSON. Saying so is the cheapest recovery.
      return fail(`arguments were not valid JSON (${call.error}). Send them again as a JSON object.`);
    }

    const tool = this.#tool(call.name);
    if (!tool) {
      return fail(`there is no tool called ${call.name}. Available: ${this.#tools.map((t) => t.name).join(', ')}`);
    }

    // Copied from a shortened call earlier in the conversation. Running it would
    // put the placeholder where the content should be.
    if (tool.mutates && isElided(call.arguments)) {
      return fail('these arguments contain a "characters elided by compaction" placeholder, not real content. '
        + 'Read the file if you need what it stood for, then send the full text.');
    }

    // Asked first, because afterwards the conversation could not be sent on.
    if (tool.localOnly && this.#router.eligible({ localOnly: true }).length === 0) {
      return fail(`${tool.name} returns content that may only go to a local provider, and none is available.`);
    }

    let decision = this.#policy.decide(tool);
    if (decision === DECISION.ask) {
      const answer = await this.#prompt.ask(tool, call.args, this.#policy.questions(tool), { signal });
      signal?.throwIfAborted();
      decision = answer.decision;
      this.#policy.record(tool, answer);
      if (decision === DECISION.deny) return fail(answer.reason ?? 'not permitted');
    }
    if (decision === DECISION.deny) return fail(`${tool.name} is not permitted in this session.`);

    // A failure is restricted too: its message comes from the same server.
    const { localOnly } = tool;
    try {
      return { ok: true, localOnly, content: await tool.invoke(call.args, { root: this.#root, signal, maxChars: this.#maxToolResultChars }) };
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      if (e instanceof ToolError) return { ...fail(e.message), localOnly };
      // An unexpected failure is still reported rather than thrown: the model
      // can often work around one, and it cannot work around a session that
      // ended.
      return { ...fail(`${tool.name} failed: ${e.message}`), localOnly };
    }
  }
}

export { Conversation };
