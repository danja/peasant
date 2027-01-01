// The keyboard, for a session driven from a browser.
//
// It has the start() and prefill() of ui/Repl.js and the choose() that
// permission/Prompt.js asks with. The other methods are what the browser does.
// Each of those returns false when it came too late to mean anything: a second
// browser, or a second tap, must not answer the question after the one it saw.

import { randomUUID } from 'node:crypto';
import { strip } from '../ui/Ansi.js';
import { reportFailure } from '../ui/Repl.js';
import { WebTerminal } from './WebTerminal.js';

export class Front {
  #channel;
  #signal;
  #takeLine = null;
  #turn = null;
  #question = null;

  // `signal` ends the session, as leaving the REPL does.
  constructor({ channel, signal }) {
    this.#channel = channel;
    this.#signal = signal;
    this.terminal = new WebTerminal(channel);
  }

  async start(handle) {
    const term = this.terminal;
    term.line(term.paint('/help lists commands.', 'grey'));
    for (;;) {
      const line = await this.#nextLine();
      if (line === null) return;
      this.#turn = new AbortController();
      this.#channel.update({ phase: 'working' });
      try {
        const signal = AbortSignal.any([this.#signal, this.#turn.signal]);
        if (await handle(line, { signal }) === false) return;
      } catch (e) {
        reportFailure(term, e);
      } finally {
        this.#turn = null;
        term.clearStatus();
        term.endLine();
      }
    }
  }

  prefill(text) { this.#channel.prefill(text); }

  // The next line sent, or null once the session is over.
  #nextLine() {
    if (this.#signal.aborted) return null;
    return new Promise((resolve) => {
      const finish = (line) => {
        this.#takeLine = null;
        this.#signal.removeEventListener('abort', onAbort);
        resolve(line);
      };
      const onAbort = () => finish(null);
      this.#signal.addEventListener('abort', onAbort);
      this.#takeLine = finish;
      this.#channel.update({ phase: 'ready' });
    });
  }

  // Waits for as long as it takes, as the terminal does, whether or not anyone
  // is connected. An arrow function because Prompt is given it on its own.
  choose = ({ question, choices, signal }) => new Promise((resolve, reject) => {
    const ends = signal ? AbortSignal.any([signal, this.#signal]) : this.#signal;
    ends.throwIfAborted();
    const finish = (settle) => {
      this.#question = null;
      ends.removeEventListener('abort', onAbort);
      this.#channel.update({ question: null });
      settle();
    };
    const onAbort = () => finish(() => reject(ends.reason));
    ends.addEventListener('abort', onAbort);
    const id = randomUUID();
    this.#question = { id, choices, answer: (choice) => finish(() => resolve(choice)) };
    // Without the "[y]es / [n]o", which names keys: here there are buttons.
    const asked = strip(question).split(' [y]')[0].trim();
    this.#channel.update({ question: { id, question: asked, choices } });
  });

  send(text) {
    if (!this.#takeLine) return false;
    this.#channel.user(text);
    this.#takeLine(text);
    return true;
  }

  answer(id, choice) {
    const asked = this.#question;
    if (asked?.id !== id || !asked.choices.includes(choice)) return false;
    asked.answer(choice);
    return true;
  }

  interrupt() {
    if (!this.#turn) return false;
    this.#turn.abort();
    return true;
  }
}
