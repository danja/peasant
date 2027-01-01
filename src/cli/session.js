// The interactive session.
//
// The conversation persists between prompts, which is the point: the harness is
// cheaper to use across several related questions than as a series of one-shot
// commands, because the model has already read the files.
//
// It is also what makes Ctrl-C matter. Interrupting a request must leave the
// conversation intact, or an interrupt costs everything that has been built up.

import path from 'node:path';
import os from 'node:os';
import { Repl } from '../ui/Repl.js';
import { Conversation } from '../agent/Conversation.js';
import { systemPrompt } from '../agent/prompt.js';
import { build, assertCanAsk } from './context.js';
import { makeLoop, runTurn } from './agent.js';
import { engineName } from '../tools/search/index.js';
import { specs } from '../tools/registry.js';
import { closeServers } from '../mcp/connect.js';
import { loadCommands, expand } from './commands.js';
import { repositoryOf } from './repository.js';
import { readTurnLimit } from '../config/preferences.js';
import { Store } from '../session/Store.js';
import { loadContext, renderContext } from '../agent/context-files.js';

const COMMANDS = {
  '/help': 'list these commands',
  '/clear': 'start a new conversation, keeping the session',
  '/providers': 'show which providers are configured',
  '/provider': 'put one provider first for the rest of this session',
  '/tools': 'list the tools available, including any from MCP servers',
  '/turns': 'show how many turns one task may take, or set it for this session: /turns 80',
  '/tokens': 'show what this conversation costs per request',
  '/compact': 'summarise the older half of the conversation now',
  '/rewind': 'restore the conversation before the last task and bring its prompt back',
  '/allow': 'stop asking before running tools, for this session',
  '/exit': 'leave',
};

// `front` takes the place of the keyboard, for `peasant serve`: it has the start()
// and prefill() of a Repl, and choose() for the permission questions. Everything
// else is the same session.
export async function session(term, env, { allowAll, selected, resume = null, signal, front = null }) {
  const ctx = await build(term, env, { allowAll, selected, signal, choose: front?.choose });
  try {
    return await interact(term, env, ctx, resume, front);
  } finally {
    await closeServers(ctx.mcpClients);
    await ctx.closeResources?.();
  }
}

async function interact(term, env, ctx, resume, front) {
  if (!assertCanAsk(term, ctx.policy, ctx.prompt)) return 64;

  const loop = makeLoop(ctx);
  const store = Store.open({ env });
  const custom = loadCommands({ env, root: ctx.root });

  let conversation = fresh(ctx);
  let turns = 0;
  let record = null;
  let known = 0;
  let checkpoint = null;

  if (resume !== null) {
    const found = resume === true ? store.latestFor(ctx.root) : { id: resume };
    if (!found) {
      term.error(term.paint(
        `no session to resume in ${ctx.root}. "peasant sessions" lists what there is.`, 'yellow'));
    } else {
      try {
        const { messages, turns: past, checkpoint: saved, localOnly } = store.read(found.id);
        // A session recorded before the system message was persisted, or one
        // saved by an older version, gets a fresh one rather than continuing
        // with no instructions at all.
        const restored = messages[0]?.role === 'system'
          ? messages
          : [{ role: 'system', content: systemPrompt(ctx) }, ...messages];
        conversation = Conversation.fromJSON(restored, { localOnly });
        // An interrupted session can have been saved mid-turn, with tool calls
        // that were never answered. Resuming into that state would refuse every
        // message, so the orphans are closed off first.
        record = store.open(found.id);
        const recorded = conversation.length;
        conversation.abandonPending('the session was interrupted and resumed');
        record.sync(conversation.messages, recorded);
        known = conversation.length;
        turns = past;
        checkpoint = saved;
        term.line(term.paint(
          `resumed ${found.id} — ${messages.length} messages, ${past} turns`, 'grey'));
      } catch (e) {
        term.error(term.paint(`could not resume: ${e.message}`, 'yellow'));
      }
    }
  }

  if (record === null) {
    record = store.create({ root: ctx.root, keep: ctx.prefs.keepSessions });
    // From zero, not from the current length: the system message is part of the
    // conversation and a session resumed without it has lost its instructions.
    known = record.sync(conversation.messages, 0);
  }

  term.line(term.paint(`peasant  ${ctx.root}`, 'bold'));
  term.line(term.paint(
    `  ${ctx.clients.map((c) => c.name).join(', ')} · ${engineName()} · permissions: ${ctx.policy.mode}`
    + `${ctx.mcpTools.length > 0 ? ` · ${ctx.mcpTools.length} mcp tools from ${ctx.mcpClients.length}` : ''}`,
    'grey'));
  for (const f of ctx.contextFiles.found) {
    term.line(term.paint(`  ${f.file} (${f.chars} chars, every turn)`, 'grey'));
  }

  const historyFile = path.join(
    env.PEASANT_HOME ? expandHome(env.PEASANT_HOME) : path.join(os.homedir(), '.peasant'),
    'history',
  );

  term.line(term.paint(`  session ${record.id}`, 'grey'));

  const repl = front ?? new Repl({ terminal: term, historyFile });

  await repl.start(async (line, { signal }) => {
    const input = line;
    if (line.startsWith('/')) {
      const [command, ...words] = line.split(/\s+/);

      // A custom command is a prompt, not a branch: it expands and then takes
      // exactly the same path as anything typed.
      const found = custom.get(command.slice(1).toLowerCase());
      if (found) {
        try {
          line = expand(found, words.join(' '), { repository: () => repositoryOf(ctx.root) });
        } catch (e) {
          term.line(term.paint(`  ${command}: ${e.message}`, 'yellow'));
          return true;
        }
      } else {
      switch (command) {
        case '/exit':
        case '/quit':
          return false;
        case '/help':
          for (const [name, what] of Object.entries(COMMANDS)) {
            term.line(`  ${term.paint(name.padEnd(12), 'bold')} ${term.paint(what, 'grey')}`);
          }
          for (const c of custom.values()) {
            term.line(`  ${term.paint(`/${c.name}`.padEnd(12), 'cyan')} `
              + term.paint(c.description ?? path.basename(c.file), 'grey'));
          }
          if (custom.size === 0) {
            term.line(term.paint('  a file in .peasant/commands/ becomes a command of its own', 'grey'));
          }
          return true;
        case '/clear': {
          // Re-read the context files. This already rebuilds the system prompt,
          // so it is the natural moment to notice that PEASANT.md has changed;
          // otherwise editing it mid-session does nothing until a restart.
          const reloaded = loadContext({ root: ctx.root, env });
          for (const note of reloaded.notes) term.line(term.paint(`  ${note}`, 'yellow'));
          ctx.context = renderContext(reloaded.found);
          ctx.contextFiles = reloaded;

          conversation = fresh(ctx);
          turns = 0;
          checkpoint = null;
          record = store.create({ root: ctx.root, keep: ctx.prefs.keepSessions });
          known = conversation.length;
          record.sync(conversation.messages, 0);
          term.line(term.paint(
            `  new conversation (${record.id})`
            + `${reloaded.found.length > 0 ? `, ${reloaded.chars} chars of context re-read` : ''}`, 'grey'));
          return true;
        }
        case '/rewind': {
          if (!checkpoint) {
            term.line('  No task checkpoint to rewind to.');
            return true;
          }
          conversation = Conversation.fromJSON(checkpoint.messages, { localOnly: conversation.localOnly });
          turns = checkpoint.turns;
          known = conversation.length;
          record.rewind();
          repl.prefill(checkpoint.prompt);
          checkpoint = null;
          term.line('  Conversation rewound. File changes are still on disk.');
          return true;
        }
        case '/tools': {
          const builtin = ctx.tools.filter((x) => !x.external);
          const external = ctx.mcpTools.filter(t => ctx.isActive?.(t.server) ?? true);
          if (ctx.services?.length) term.line('  automatic MCP: ' + ctx.services.join(', '));
          term.line(term.paint(`  ${builtin.map((x) => x.name).join(', ')}`, 'grey'));
          for (const t of external) {
            term.line(`  ${term.paint(t.name, 'cyan')}`
              + term.paint(t.mutates ? '  (asks first)' : '', 'yellow'));
          }
          if (external.length === 0 && !ctx.services?.length) {
            term.line(term.paint('  no MCP servers connected; "peasant mcp" explains how', 'grey'));
          }
          return true;
        }
        case '/provider': {
          const wanted = words[0];
          if (!wanted) {
            term.line(term.paint(
              `  currently ${ctx.router.clients.map((c) => c.name).join(', ')}`, 'grey'));
            term.line(term.paint('  /provider <name> puts one first', 'grey'));
            return true;
          }
          try {
            const chosen = ctx.router.prefer(wanted);
            term.line(term.paint(`  ${chosen.name} first, on ${chosen.model}`, 'grey'));
          } catch (e) {
            term.line(term.paint(`  ${e.message}`, 'yellow'));
          }
          return true;
        }
        case '/providers':
          for (const c of ctx.clients) {
            const s = c.limiter.state;
            const budget = s.tokens.remaining === null
              ? 'budget not yet reported'
              : `${s.tokens.remaining}/${s.tokens.limit} tokens left`;
            const retired = ctx.router.retired.has(c.name) ? term.paint('  withdrawn', 'yellow') : '';
            term.line(`  ${term.paint(c.name.padEnd(12), 'bold')} ${term.paint(`${c.model}  ${budget}`, 'grey')}${retired}`);
          }
          return true;
        case '/turns':
          if (words[0]) {
            try {
              loop.maxTurns = readTurnLimit(words[0], '/turns');
            } catch (e) {
              term.line(term.paint(`  ${e.message}`, 'yellow'));
              return true;
            }
          }
          term.line(term.paint(`  a task may take ${loop.maxTurns} turn${loop.maxTurns === 1 ? '' : 's'}`, 'grey'));
          return true;
        case '/tokens': {
          const estimate = ctx.budget.estimate(conversation, specs(ctx.tools));
          const client = ctx.router.clients[0];
          const limit = client ? ctx.budget.limitFor(client) : null;
          term.line(term.paint(
            `  ${conversation.length} messages over ${turns} turn${turns === 1 ? '' : 's'}`, 'grey'));
          term.line(term.paint(
            `  about ${estimate} tokens per request`
            + `${limit === null ? ' (no limit reported)' : ` of ${limit} available`}`, 'grey'));
          term.line(term.paint(
            `  estimator correction ${ctx.estimator.correction.toFixed(2)}`
            + ` after ${ctx.estimator.observations} response${ctx.estimator.observations === 1 ? '' : 's'}`, 'grey'));
          return true;
        }
        case '/compact': {
          const [client] = ctx.router.eligible({ localOnly: conversation.localOnly });
          const notes = client ? ctx.budget.notesFor(conversation, specs(ctx.tools), client) : null;
          const outcome = await ctx.compactor.compact(conversation, { signal, notes });
          if (outcome.compacted) {
            conversation = outcome.conversation;
            record.reset(conversation.messages);
            known = conversation.length;
            term.line(term.paint(
              `  summarised ${outcome.summarised} messages: ${outcome.before} -> ${outcome.after} tokens`, 'grey'));
          } else {
            term.line(term.paint(`  not compacted: ${outcome.reason}`, 'yellow'));
          }
          return true;
        }
        case '/allow':
          for (const t of ['write', 'edit', 'bash']) ctx.policy.rememberAllow(t);
          term.line(term.paint('  tools will run without asking, for this session', 'grey'));
          return true;
        default:
          term.line(term.paint(`  unknown command ${command}; /help lists them`, 'yellow'));
          return true;
      }
      }
    }

    checkpoint = { prompt: input, messages: conversation.messages, turns };
    conversation.user(line);
    turns++;
    record.turn(turns, input);

    try {
      const { done } = await runTurn(term, loop, conversation, {
        signal, router: ctx.router, adopt: (shorter) => { conversation = shorter; },
        save: record.follow(conversation, known),
      });
      if (done?.reason === 'question') {
        term.line(term.paint('  answer it, or say "go on" to let it search further', 'yellow'));
      }
      if (done?.reason === 'turn limit') {
        term.line(term.paint('  stopped at the turn limit; /turns <n> raises it, then ask it to continue', 'yellow'));
      }
    } finally {
      known = conversation.length;
    }
    return true;
  });

  term.line(term.paint('bye', 'grey'));
  return 0;
}

function fresh({ root, context, mcpTools, services }) {
  return new Conversation({ system: systemPrompt({ root, context, mcpTools, services }) });
}

function expandHome(p) {
  return p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p;
}
