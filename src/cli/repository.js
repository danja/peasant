// Which repository the workspace belongs to, as a web address.
//
// Read from git's own config file rather than by running git: a slash command
// should not start a process to fill in a blank.
//
// That file belongs to the project being worked on, and what comes out of here
// goes into a prompt, so only a plain web address is ever returned. A user name
// or token in the remote is dropped, and never repeated in an error.

import fs from 'node:fs';
import path from 'node:path';

const PLAIN = /^[\w.-]+\/[\w.~-]+(?:\/[\w.~-]+)+$/; // host/owner/name

function webAddress(remote) {
  const scp = remote.match(/^[\w.-]+@([\w.-]+):(?!\/\/)(.+)$/);
  const url = remote.match(/^(?:https?|ssh|git):\/\/(?:[^@/]*@)?([\w.-]+)(?::\d+)?\/(.+)$/);
  const [, host, rest] = scp ?? url ?? [];
  if (!host) return null;
  const address = `${host}/${rest.replace(/\/+$/, '').replace(/\.git$/, '')}`;
  return PLAIN.test(address) ? `https://${address}` : null;
}

// The directory holding `config`. In a worktree or a submodule, `.git` is a file
// that says where to look.
function gitDir(root) {
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    const git = path.join(dir, '.git');
    const stat = fs.statSync(git, { throwIfNoEntry: false });
    if (stat?.isDirectory()) return git;
    if (stat?.isFile()) {
      const target = fs.readFileSync(git, 'utf8').match(/^gitdir:\s*(.+?)\s*$/m)?.[1];
      if (!target) throw new Error(`${git} does not say where its repository is`);
      const real = path.resolve(dir, target);
      const common = path.join(real, 'commondir');
      return fs.existsSync(common) ? path.resolve(real, fs.readFileSync(common, 'utf8').trim()) : real;
    }
    if (path.dirname(dir) === dir) throw new Error(`${root} is not in a git repository`);
  }
}

function remotes(config) {
  const found = new Map();
  let name = null;
  for (const line of config.split('\n')) {
    const section = line.match(/^\s*\[(.*)\]/);
    if (section) name = section[1].match(/^remote "(.+)"$/)?.[1] ?? null;
    const url = name && line.match(/^\s*url\s*=\s*"?(.+?)"?\s*$/)?.[1];
    if (url && !found.has(name)) found.set(name, url);
  }
  return found;
}

export function repositoryOf(root) {
  const file = path.join(gitDir(root), 'config');
  const found = remotes(fs.readFileSync(file, 'utf8'));
  const name = found.has('origin') ? 'origin' : [...found.keys()][0];
  if (!name) throw new Error('this repository has no remote');
  if (name !== 'origin' && found.size > 1) {
    throw new Error(`this repository has several remotes and none is called origin: ${[...found.keys()].join(', ')}`);
  }
  const address = webAddress(found.get(name));
  if (!address) throw new Error(`the remote ${name} in ${file} is not a web address`);
  return address;
}
