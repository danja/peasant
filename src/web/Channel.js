// What every connected browser sees: one log, and what is happening now.
//
// The log is kept so that a browser can arrive late, or come back after a phone
// has slept, and be shown the session as it stands. Nothing depends on anyone
// being connected.

export class Channel {
  #workspace;
  #limit;
  #log = [];
  #size = 0;
  #state = { phase: 'starting', status: '', question: null };
  #listeners = new Set();

  constructor({ workspace, limit }) {
    this.#workspace = workspace;
    this.#limit = limit;
  }

  // Returns a function that unsubscribes. The listener is first sent everything.
  subscribe(listener) {
    listener(this.#everything());
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // Spans from Ansi.js's spanReader.
  output(spans) { this.#record({ type: 'output', spans }, spans.reduce((n, s) => n + s.text.length, 0)); }

  // Something the user said.
  user(text) { this.#record({ type: 'user', text }, text.length); }

  // Puts text in the input box. Not logged: a browser arriving later has its own.
  prefill(text) { this.#send({ type: 'prefill', text }); }

  //   phase      starting | ready | working | ended
  //   status     a passing line such as "thinking..."
  //   question   { id, question, choices } while one waits for an answer
  update(change) {
    this.#state = { ...this.#state, ...change };
    this.#send({ type: 'state', state: this.#state });
  }

  // A different session starts from an empty log.
  clear() {
    this.#log = [];
    this.#size = 0;
    this.#state = { phase: 'starting', status: '', question: null };
    this.#send(this.#everything());
  }

  #everything() {
    return { type: 'reset', workspace: this.#workspace, log: this.#log.map((entry) => entry.event), state: this.#state };
  }

  #record(event, size) {
    this.#log.push({ event, size });
    this.#size += size;
    while (this.#size > this.#limit && this.#log.length > 1) this.#size -= this.#log.shift().size;
    this.#send(event);
  }

  #send(event) {
    for (const listener of this.#listeners) listener(event);
  }
}
