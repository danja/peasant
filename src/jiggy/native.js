// The optional reader and studio come from the user's trusted Jiggy installation.
// Never resolve executable code from a session file, MCP response or project .env.
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

function jiggyHome() {
  const home = process.env.JIGGY_HOME || join(homedir(), 'github', 'jiggy');
  if (!isAbsolute(home)) throw new Error('JIGGY_HOME must be an absolute path');
  return home;
}

export async function jiggy(file) {
  const home = jiggyHome();
  try {
    return await import(pathToFileURL(join(home, file)));
  } catch (error) {
    throw new Error(`Check the Jiggy checkout and its installed dependencies at ${home}: ${error.message}`);
  }
}

export async function decode(bytes) {
  const { Project } = await jiggy('src/model/Project.js');
  const { readProject } = await jiggy('src/rdf/ProjectReader.js');
  const { parseText } = await jiggy('src/rdf/parse.js');
  let turtle, media;
  if (bytes[0] === 80 && bytes[1] === 75) {
    const { readZip } = await jiggy('src/host/Zip.js');
    const { unpackSession } = await jiggy('src/host/SessionArchive.js');
    ({ turtle, media } = unpackSession(await readZip(bytes)));
  } else {
    turtle = bytes.toString('utf8');
    media = new Map();
  }
  const read = readProject(await parseText(turtle, 'https://session.invalid/'));
  const project = new Project();
  project.apply(read.changes);
  return { project, media, iri: read.iri };
}

export async function songGuide() {
  const { readFile } = await import('node:fs/promises');
  return readFile(join(jiggyHome(), 'docs/song-rdf.md'), 'utf8');
}
