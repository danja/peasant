import fs from 'node:fs';
import { DEFAULTS } from '../config/preferences.js';
import { defineTool, ToolError } from './Tool.js';
import { resolveInside, display, isBinary } from './paths.js';

// Line numbers are worth their tokens: they are what `edit` and a person both
// refer to, and a model asked to change line 40 of an unnumbered file guesses.
const DEFAULT_LIMIT = 400;

// Kept clear for the closing note, and for the one saying a line was cut.
const NOTE_ROOM = 120;

export default defineTool({
  name: 'read',
  description:
    'Read a text file from the workspace, with line numbers. Returns at most a window of lines; '
    + 'use offset and limit to page through a large file rather than reading it whole.',
  mutates: false,
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      path: { type: 'string', description: 'Path relative to the workspace root.' },
      offset: { type: 'integer', minimum: 1, default: 1, description: 'First line to read, 1-based.' },
      limit: {
        type: 'integer', minimum: 1, maximum: 2000, default: DEFAULT_LIMIT,
        description: `How many lines to read. Defaults to ${DEFAULT_LIMIT}.`,
      },
    },
    required: ['path'],
  },

  run({ path: relative, offset, limit }, { root, maxChars = DEFAULTS.maxToolResultChars }) {
    const file = resolveInside(root, relative);
    const stat = fs.statSync(file);
    if (stat.isDirectory()) throw new ToolError(`${relative} is a directory; use ls`);

    const buffer = fs.readFileSync(file);
    if (isBinary(buffer)) throw new ToolError(`${display(root, file)} is a binary file`);

    const lines = buffer.toString('utf8').split('\n');
    // A trailing newline produces a final empty element that is not a line.
    if (lines.at(-1) === '') lines.pop();

    const start = Math.min(offset - 1, lines.length);
    const window = lines.slice(start, start + limit);
    const width = String(start + window.length).length;

    if (window.length === 0) {
      return lines.length === 0
        ? `${display(root, file)} is empty`
        : `${display(root, file)} has ${lines.length} lines; offset ${offset} is past the end`;
    }
    // Whole lines only, and stop before the cap every result is held to. Cut
    // there instead, the *middle* would go, and the closing note would send the
    // model past lines it never saw.
    const head = `${display(root, file)} (${lines.length} lines)`;
    let room = maxChars - head.length - NOTE_ROOM;
    const body = [];
    for (const [i, line] of window.entries()) {
      const text = `${String(start + i + 1).padStart(width)}\t${line}`;
      if (text.length + 1 > room) {
        // A single line longer than the whole cap: show its start and move on,
        // or every read from here would return nothing.
        if (body.length === 0) body.push(`${text.slice(0, Math.max(0, room))} [line cut: ${line.length} characters]`);
        break;
      }
      body.push(text);
      room -= text.length + 1;
    }

    const shown = start + body.length;
    const more = shown < lines.length
      ? `\n\n[${lines.length - shown} more lines; read again with offset ${shown + 1}]`
      : '';
    return `${head}\n${body.join('\n')}${more}`;
  },
});
