// A Terminal whose screen is a Channel.
//
// Everything that prints to a terminal prints here unchanged, colours included,
// so the browser cannot show a session differently from the command line. Only
// the status line differs: a terminal overwrites it in place.

import { Terminal } from '../ui/Terminal.js';
import { spanReader, strip } from '../ui/Ansi.js';

export class WebTerminal extends Terminal {
  #channel;

  constructor(channel) {
    const spans = spanReader();
    const out = { write: (text) => channel.output(spans(text)) };
    super({ out, err: out, colour: true });
    this.#channel = channel;
  }

  status(text) { this.#channel.update({ status: strip(text).trim() }); }

  clearStatus() { this.#channel.update({ status: '' }); }
}
