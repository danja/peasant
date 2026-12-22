import { createInterface } from 'node:readline';
import { Terminal } from '../ui/Terminal.js';
import { run } from './run.js';

const VERSIONS = ['2025-11-25', '2025-06-18'];
const MAX_TASK = 32_000;
const TIMEOUT_MS = 120_000;
const TOOL = {
  name: 'delegate',
  description: 'Delegate one read-only repository task to Peasant. Returns its answer and saved session ID.',
  inputSchema: {
    type: 'object',
    properties: { task: { type: 'string', minLength: 1, maxLength: MAX_TASK } },
    required: ['task'],
    additionalProperties: false,
  },
};

function toolResult(data, text) {
  return {
    content: [{ type: 'text', text }],
    structuredContent: data,
    isError: data.status !== 'done',
  };
}

export async function mcpServer(term, env, { version, signal, input = process.stdin }) {
  signal.throwIfAborted();
  const lines = createInterface({ input, crlfDelay: Infinity, terminal: false });
  const discard = { write() {} };
  const trace = new Terminal({ out: discard, colour: false });
  const send = (id, fields) => term.line(JSON.stringify({ jsonrpc: '2.0', id, ...fields }));
  const error = (id, code, message) => send(id, { error: { code, message } });
  let initialized = false;
  let ready = false;
  let active = null;
  let closed = false;

  async function delegate(id, task, controller) {
    const deadline = AbortSignal.timeout(TIMEOUT_MS);
    const taskSignal = AbortSignal.any([controller.signal, deadline]);
    let session = null;
    let outcome;
    try {
      outcome = await run(trace, env, task, {
        readOnly: true, signal: taskSignal,
        event: (type, fields) => {
          if (type === 'run.session') session = fields.session;
        },
      });
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (!deadline.aborted) term.error(cause.message);
      outcome = deadline.aborted
        ? { status: 'timeout', exit_code: 2 }
        : { status: 'error', exit_code: 70 };
    }
    if (closed || controller.signal.aborted) return;
    const summary = outcome.answer ?? `Peasant ended with status ${outcome.status}.`;
    const text = session ? `${summary}\n\nPeasant session: ${session}` : summary;
    send(id, { result: toolResult({ ...outcome, session }, text) });
  }

  function receive(line) {
    let request;
    try { request = JSON.parse(line); } catch { error(null, -32700, 'Parse error'); return; }
    const id = request?.id;
    if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string'
        || (id !== undefined && typeof id !== 'string' && !Number.isInteger(id))) {
      error(null, -32600, 'Invalid request');
      return;
    }
    if (id === undefined) {
      if (request.method === 'notifications/initialized' && initialized) ready = true;
      if (request.method === 'notifications/cancelled' && active && active.id === request.params?.requestId) {
        active.controller.abort();
      }
      return;
    }
    const { method, params } = request;
    if (method === 'ping') { send(id, { result: {} }); return; }
    if (method === 'initialize' && !initialized) {
      if (typeof params?.protocolVersion !== 'string') { error(id, -32602, 'Expected a protocol version'); return; }
      initialized = true;
      send(id, { result: {
        protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'peasant', version },
      } });
      return;
    }
    if (!ready) { error(id, -32000, 'Initialize Peasant first'); return; }
    if (method === 'tools/list') { send(id, { result: { tools: [TOOL] } }); return; }
    if (method !== 'tools/call') { error(id, -32601, 'Method not found'); return; }
    if (params?.name !== TOOL.name) { error(id, -32602, 'Unknown tool'); return; }

    const args = params.arguments;
    if (typeof args?.task !== 'string' || args.task.trim() === '' || args.task.length > MAX_TASK
        || Object.keys(args).length !== 1) {
      error(id, -32602, `Expected a non-empty task of at most ${MAX_TASK} characters`);
      return;
    }
    if (active) {
      send(id, { result: toolResult({ status: 'busy' }, 'Peasant is handling another task. Retry after it completes.') });
      return;
    }
    const controller = new AbortController();
    active = { id, controller, done: delegate(id, args.task, controller).finally(() => { active = null; }) };
  }

  const stop = () => lines.close();
  signal.addEventListener('abort', stop, { once: true });
  try {
    await new Promise((resolve) => {
      lines.once('close', resolve);
      lines.on('line', receive);
    });
  } finally {
    closed = true;
    signal.removeEventListener('abort', stop);
    lines.off('line', receive);
    active?.controller.abort();
    await active?.done;
  }
  return 0;
}
