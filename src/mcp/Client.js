// An MCP client: handshake, list what a server offers, call it.
//
// Deliberately small. peasant wants tools; resources and prompts are not
// implemented rather than half-implemented, so nothing pretends to support
// them.

import { JsonRpc, JsonRpcError } from './JsonRpc.js';
import { StdioTransport } from './StdioTransport.js';
import { HttpTransport } from './HttpTransport.js';
import { DEFAULTS } from '../config/preferences.js';

const BACKEND_FAILURE = /broken pipe|connection reset|connection refused|cannot connect to REAPER/i;
const TRANSPORT_FAILURE = /\bepipe\b|connection is closed|closed the connection|process is not running|fetch failed|HTTP (404|410)\b/i;

const PROTOCOL_VERSION = '2025-06-18';

export class McpClient {
  #name;
  #transport;
  #rpc = null;
  #serverInfo = null;
  #tools = [];
  #fresh;
  #timeoutMs;
  #disconnected = false;

  constructor({ name, transport }) {
    this.#name = name;
    this.#transport = transport;
  }

  // One entry from mcp.json becomes one client. `command` means stdio, `url`
  // means HTTP; declaring both is a configuration error rather than a
  // preference to guess at.
  static fromConfig(name, config, { cwd = process.cwd(), fetch: fetchImpl } = {}) {
    const hasCommand = Boolean(config.command);
    const hasUrl = Boolean(config.url);

    if (hasCommand && hasUrl) {
      throw new Error(`mcp server ${name}: declares both command and url; it can only be one`);
    }
    if (!hasCommand && !hasUrl) {
      throw new Error(`mcp server ${name}: needs either command (stdio) or url (http)`);
    }

    const transport = hasCommand
      ? new StdioTransport({ command: config.command, args: config.args ?? [], env: config.env ?? {}, cwd })
      : new HttpTransport({ url: config.url, headers: config.headers ?? {}, fetch: fetchImpl });

    const client = new McpClient({ name, transport });
    client.#fresh = () => McpClient.fromConfig(name, config, { cwd, fetch: fetchImpl });
    return client;
  }

  get name() { return this.#name; }
  get serverInfo() { return this.#serverInfo; }
  get tools() { return this.#tools; }
  get transport() { return this.#transport; }

  async connect({ signal, timeoutMs = DEFAULTS.mcpConnectTimeoutMs } = {}) {
    this.#timeoutMs = timeoutMs;
    await this.#transport.start();
    this.#rpc = new JsonRpc({ transport: this.#transport, timeoutMs });

    const result = await this.#rpc.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'peasant', version: '0.0.0' },
    }, { signal, timeoutMs });

    this.#serverInfo = result?.serverInfo ?? null;

    // Required by the specification, and servers do enforce it: without the
    // notification the server considers the handshake unfinished and refuses
    // everything after.
    await this.#rpc.notify('notifications/initialized', {});

    this.#tools = await this.#listTools({ signal, timeoutMs });
    return this;
  }

  async #listTools({ signal, timeoutMs }) {
    const collected = [];
    let cursor;

    // Paginated, and a server with many tools does paginate. A client that
    // reads the first page only silently loses the rest.
    do {
      const page = await this.#rpc.request('tools/list', cursor ? { cursor } : {}, { signal, timeoutMs });
      for (const tool of page?.tools ?? []) collected.push(tool);
      cursor = page?.nextCursor;
    } while (cursor && collected.length < 500);

    return collected;
  }

  // Adapters and permission decisions refer to the original declarations.
  // Never run a changed tool under an old readOnlyHint or input schema.
  #check(tools) {
    if (JSON.stringify(tools) !== JSON.stringify(this.#tools)) {
      this.#disconnected = true;
      throw new Error('MCP tool declarations changed. Restart Peasant to refresh permissions and schemas.');
    }
  }

  async #reconnect(signal) {
    this.#disconnected = true;
    signal?.throwIfAborted();
    const next = this.#fresh();
    try {
      await next.connect({ signal, timeoutMs: this.#timeoutMs });
      this.#check(next.tools);
    } catch (error) {
      await next.close().catch(() => {});
      throw error;
    }
    await this.close().catch(() => {});
    this.#transport = next.#transport;
    this.#rpc = next.#rpc;
    this.#serverInfo = next.serverInfo;
    this.#disconnected = false;
  }

  async revalidate({ signal } = {}) {
    if (this.#disconnected && this.#fresh) return this.#reconnect(signal);
    let tools;
    try {
      tools = await this.#listTools({ signal, timeoutMs: this.#timeoutMs });
    } catch (error) {
      if (!this.#fresh || signal?.aborted) throw error;
      return this.#reconnect(signal);
    }
    this.#check(tools);
  }

  async callTool(name, args, { signal, timeoutMs = 120_000 } = {}) {
    if (this.#disconnected) {
      if (!this.#fresh) throw new Error('Restart Peasant to refresh MCP declarations.');
      await this.#reconnect(signal);
    }
    let result;
    try {
      result = await this.#rpc.request('tools/call', {
        name, arguments: args ?? {},
      }, { signal, timeoutMs });
      // Some bridges return a successful RPC containing a failed backend call.
      let data = result?.structuredContent;
      if (!data && result?.content?.[0]?.type === 'text') {
        const text = result.content[0].text;
        if (BACKEND_FAILURE.test(text)) {
          try { data = JSON.parse(text); } catch { /* plain text */ }
        }
      }
      const failure = data?.success === false ? data.error : result?.isError ? renderContent(result.content ?? []) : '';
      if (BACKEND_FAILURE.test(failure)) throw new Error(failure);
    } catch (error) {
      if (!this.#fresh || signal?.aborted) throw error;
      if (!TRANSPORT_FAILURE.test(error.message) && !BACKEND_FAILURE.test(error.message)) throw error;
      // The server might have committed a write before the reply was lost.
      let status = 'Reconnected to MCP. Backend availability is unverified.';
      try {
        await this.#reconnect(signal);
      } catch (recovery) {
        signal?.throwIfAborted();
        status = `Reconnect failed: ${recovery.message}.`;
      }
      throw new Error(`${error.message}. ${status} Call was not replayed. Check state with a read before retrying.`);
    }

    // MCP reports a tool's own failure in the result rather than as a protocol
    // error, which is right: the call succeeded, the tool did not.
    return {
      isError: Boolean(result?.isError),
      text: renderContent(result?.content ?? []),
      structured: result?.structuredContent ?? null,
    };
  }

  async close() {
    await this.#rpc?.close();
  }
}

// MCP content is a list of typed blocks. Only text is rendered: an image or an
// embedded resource has no useful representation in a terminal transcript, and
// saying so is better than silently dropping it.
function renderContent(blocks) {
  const parts = [];
  for (const block of blocks) {
    if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    else if (block?.type === 'resource' && block.resource?.text) parts.push(block.resource.text);
    else if (block?.type) parts.push(`[${block.type} content, not shown]`);
  }
  return parts.join('\n');
}

export { JsonRpcError };
