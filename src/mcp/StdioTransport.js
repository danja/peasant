// MCP over a child process: newline-delimited JSON-RPC on stdin and stdout.
//
// The server's stderr is kept but never mixed into the protocol stream: many
// MCP servers log there, and a log line parsed as a message is a confusing way
// to fail.

import { spawn } from 'node:child_process';
import { withoutKeys } from '../provider/keys.js';

export class StdioTransport {
  #child = null;
  #exited = false;
  #buffer = '';
  #decoder = new TextDecoder('utf-8');
  #onMessage = () => {};
  #onClose = () => {};
  #stderr = [];
  #command;
  #args;
  #env;
  #cwd;

  constructor({ command, args = [], env = {}, cwd = process.cwd() }) {
    this.#command = command;
    this.#args = args;
    this.#env = env;
    this.#cwd = cwd;
  }

  get stderr() { return this.#stderr.join(''); }

  async start() {
    this.#child = spawn(this.#command, this.#args, {
      cwd: this.#cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      // A server that needs a provider key is given it in its own `env` block.
      env: { ...withoutKeys(), ...this.#env },
    });

    this.#child.stdout.on('data', (chunk) => this.#read(chunk));
    this.#child.stderr.on('data', (chunk) => {
      // Bounded: a chatty server must not grow the process without limit.
      this.#stderr.push(String(chunk));
      if (this.#stderr.length > 200) this.#stderr.splice(0, this.#stderr.length - 200);
    });
    this.#child.on('close', () => { this.#exited = true; this.#onClose(); });
    // Writing to a server that has already exited raises EPIPE here, and an
    // unhandled stream error ends peasant. `close` reports the failure.
    this.#child.stdin.on('error', () => {});

    // `spawn` fires when the process is actually running and `error` when it
    // could not start, which is exactly the question. An earlier version waited
    // a fixed fifty milliseconds and assumed success, which is a race in both
    // directions: too short on a loaded machine, and pure waiting otherwise.
    await new Promise((resolve, reject) => {
      const onSpawn = () => { this.#child.off('error', onError); resolve(); };
      const onError = (e) => {
        this.#child.off('spawn', onSpawn);
        reject(new Error(`cannot start ${this.#command}: ${e.message}`));
      };
      this.#child.once('spawn', onSpawn);
      this.#child.once('error', onError);
    });
    return this;
  }

  #read(chunk) {
    this.#buffer += this.#decoder.decode(chunk, { stream: true });
    let index = this.#buffer.indexOf('\n');
    while (index !== -1) {
      const line = this.#buffer.slice(0, index).trim();
      this.#buffer = this.#buffer.slice(index + 1);
      if (line !== '') this.#onMessage(line);
      index = this.#buffer.indexOf('\n');
    }
  }

  onMessage(fn) { this.#onMessage = fn; }
  onClose(fn) { this.#onClose = fn; }

  async send(text) {
    if (!this.#child || this.#exited || this.#child.killed) throw new Error('the server process is not running');
    this.#child.stdin.write(`${text}\n`);
  }

  async close() {
    if (!this.#child) return;
    this.#child.stdin.end();
    // Its own process group would be tidier, but an MCP server is expected to
    // exit when its stdin closes; SIGKILL is the backstop.
    const child = this.#child;
    this.#child = null;
    if (this.#exited) return; // `close` has been and gone; waiting would be two seconds of nothing
    await new Promise((resolve) => {
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } resolve(); }, 2000);
      child.once('close', () => { clearTimeout(timer); resolve(); });
    });
  }
}
