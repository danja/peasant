import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineTool } from '../tools/Tool.js';
import { resolveInside } from '../tools/paths.js';
import { decode } from './native.js';
import { translate } from './translate.js';

export async function exportProject(file, destination, intent, signal) {
  const source = await decode(await readFile(file, { signal }));
  const channels = intent ? JSON.parse(await readFile(intent, { encoding: 'utf8', signal })).channels : undefined;
  const { text, files } = translate(source, channels);
  signal?.throwIfAborted();
  // Never merge with an existing project. Publish the RPP only after its media.
  await mkdir(destination);
  if (files.size) await mkdir(join(destination, 'Audio'));
  for (const { name, bytes } of files.values()) {
    await writeFile(join(destination, name), bytes, { flag: 'wx', signal });
  }
  await writeFile(join(destination, 'From Jiggy.RPP'), text, { flag: 'wx', signal });
  return `From Jiggy.RPP created with ${source.project.tracks.length} tracks, ${source.project.clips.length} clips and ${files.size} audio files.`;
}

export const exportTool = defineTool({
  name: 'jiggy_export',
  description: 'Convert a saved workspace Jiggy ZIP or MIDI-only Turtle session to REAPER offline. '
    + 'Use a new folder. Render plugins to WAV stems first. For live edits inspect status, use revisions, '
    + 'audition via audio_compare or levels_read, then save. Browser downloads must be in the workspace.',
  parameters: {
    type: 'object', additionalProperties: false, required: ['session', 'destination'],
    properties: {
      session: { type: 'string', description: 'Workspace path to .zip or .ttl.' },
      destination: { type: 'string', description: 'New directory under an existing workspace folder.' },
      intent: { type: 'string', description: 'Optional intent JSON containing a zero-based channels map.' },
    },
  },
  mutates: true,
  run({ session, destination, intent }, { root, signal }) {
    return exportProject(resolveInside(root, session), resolveInside(root, destination, { mustExist: false }),
      intent && resolveInside(root, intent), signal);
  },
});
