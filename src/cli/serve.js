// `peasant serve`: the interactive session, from a browser.
//
// One workspace and one live session, shared by every browser that connects.
// Two agents changing the same files at once is not something to offer by
// accident. Opening another session is leaving this one and running
// `peasant --resume`, and goes through the same code.

import { once } from 'node:events';
import net from 'node:net';
import os from 'node:os';
import { session } from './session.js';
import { preferences } from '../config/preferences.js';
import { Store } from '../session/Store.js';
import { workspaceRoot } from '../tools/paths.js';
import { Render } from '../ui/Render.js';
import { Channel } from '../web/Channel.js';
import { Front } from '../web/Front.js';
import { createWebServer } from '../web/server.js';
import { accessToken, tokenFile } from '../web/token.js';

// Used when --host and --port are not given. Every address, because being reached
// from another machine is what the command is for; the token is what protects it.
// Flags and not settings, so that a cloned project's .env cannot undo a --host
// chosen to keep the network out.
export const HOST = '0.0.0.0';
export const PORT = 4180;

export async function serve(term, env, { allowAll, selected, resume = null, host = HOST, port = PORT, signal }) {
  const root = workspaceRoot();
  const store = Store.open({ env });
  const channel = new Channel({ workspace: root, limit: preferences(env).webBacklogChars });
  const token = accessToken(env);

  let front = null;
  let leaving = null;
  let next = resume === true ? (store.latestFor(root)?.id ?? true) : resume;
  const kept = () => store.list({ limit: 50 }).filter((s) => s.root === root && s.turns > 0);

  const seen = new Set();
  const server = createWebServer({
    channel,
    token,
    control: {
      send: (text) => front.send(text),
      answer: (id, choice) => front.answer(id, choice),
      interrupt: () => front.interrupt(),
      sessions: kept,
      open: (id) => {
        if (id !== null && !kept().some((s) => s.id === id)) return false;
        next = id;
        leaving.abort();
        return true;
      },
    },
    onClient: (address) => {
      if (seen.has(address)) return;
      seen.add(address);
      term.line(term.paint(`  ${address} connected`, 'grey'));
    },
  });

  // Before listening, so that no request can arrive without a session to go to.
  const begin = () => {
    leaving = new AbortController();
    const ends = AbortSignal.any([signal, leaving.signal]);
    front = new Front({ channel, signal: ends });
    return ends;
  };
  let ends = begin();

  server.listen(port, host);
  try {
    await once(server, 'listening');
  } catch (e) {
    if (e.code === 'EADDRINUSE') throw new Error(`port ${port} is in use; choose another with --port=NUMBER`);
    if (e.code === 'EADDRNOTAVAIL') throw new Error(`${host} is not an address of this machine`);
    throw e;
  }

  try {
    announce(term, { root, env, token, host, port: server.address().port });
    for (let first = true; !signal.aborted; first = false) {
      if (!first) ends = begin();
      const id = next;
      next = null;
      channel.clear();
      if (typeof id === 'string') showPast(channel, front.terminal, store, id);
      try {
        await session(front.terminal, env, { allowAll, selected, resume: id, signal: ends, front });
      } catch (e) {
        if (ends.aborted) continue;
        // Nothing works yet, and the person who can fix it is at the terminal.
        if (first) throw e;
        front.terminal.error(front.terminal.paint(e.message, 'red'));
        channel.update({ phase: 'ended', status: '' });
        await once(ends, 'abort');
      }
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
  term.line(term.paint('stopped', 'grey'));
  return 0;
}

function announce(term, { root, env, token, host, port }) {
  term.line(term.paint(`peasant  ${root}`, 'bold'));
  for (const address of addresses(host)) {
    term.line(`  http://${net.isIPv6(address) ? `[${address}]` : address}:${port}/#token=${token}`);
  }
  const grey = (text) => term.line(term.paint(`  ${text}`, 'grey'));
  grey(`or open the address without #token and type it in. It is kept in ${tokenFile(env)}`);
  if (isLoopback(host)) {
    grey('only this machine can connect; leave out --host to let the network in');
  } else {
    term.line(term.paint(
      '  the token lets its holder run commands as you, and this is plain HTTP: use a network you trust', 'yellow'));
  }
  grey('Ctrl-C stops it');
}

function isLoopback(host) { return host === 'localhost' || host === '::1' || host.startsWith('127.'); }

// Where a browser can reach it. Listening on every address means listing them,
// less the bridges that containers use. This machine's own comes last, and is
// there even with no network.
function addresses(host) {
  if (host !== '0.0.0.0' && host !== '::') return [host];
  const reachable = Object.entries(os.networkInterfaces())
    .filter(([name]) => !/^(?:docker|br-|veth)/.test(name))
    .flatMap(([, list]) => list)
    .filter((a) => a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
  return [...reachable, '127.0.0.1'];
}

// What was said before, which a terminal would still have above the prompt. A
// session that cannot be read is reported by the session itself.
function showPast(channel, term, store, id) {
  let messages;
  try { ({ messages } = store.read(id)); } catch { return; }
  for (const m of messages) {
    if (m.role === 'user' && typeof m.content === 'string') channel.user(m.content);
    if (m.role !== 'assistant') continue;
    if (typeof m.content === 'string' && m.content !== '') {
      const render = new Render(term);
      render.write(m.content);
      render.flush();
    }
    for (const call of m.tool_calls ?? []) term.line(term.paint(`  ${call.function.name}`, 'cyan'));
  }
}
