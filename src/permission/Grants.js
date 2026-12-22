// Answers to the MCP permission questions, kept between sessions.
//
// An MCP call is asked about from the broad end down: every MCP tool, then
// every tool from this server, then this one call. Each answer to the two broad
// questions is recorded -- a "no" as much as a "yes" -- so a question answered
// once is not asked again. "Always" for one tool is recorded too. A plain "yes"
// or "no" to a single call is not: it was an answer about that call only.
//
// Recorded per workspace, not globally. A server is known here only by the
// name its configuration gives it, and a repository's `.peasant/mcp.json` can
// declare a server with the same name as a trusted global one and a different
// command. A grant made in one project must not authorise that.
//
//   ~/.peasant/permissions.json   (or $PEASANT_HOME/permissions.json)
//
//   { "version": 1,
//     "workspaces": {
//       "/home/me/project": { "mcp": false, "servers": { "valis": true }, "tools": { "mcp_x_y": true } } } }
//
// `approvals` beside those records which of the project's own MCP servers may be
// started at all, each bound to a hash of its definition:
//
//   "approvals": { "local": { "fingerprint": "...", "allow": true } }
//
// This is peasant's own file, so a malformed one is an error rather than
// something to skip: skipping it would quietly forget every refusal in it.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDir } from '../session/Store.js';

const VERSION = 1;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

export function grantsFile(env = process.env, home = os.homedir()) {
  return path.join(dataDir(env, home), 'permissions.json');
}

function empty() { return { mcp: null, servers: {}, tools: {}, approvals: {} }; }

export class Grants {
  #file;
  #root;
  #all;

  // `file` null keeps the record in memory for this process only -- for a
  // caller that has no workspace to record against, and for tests.
  constructor({ file, root }) {
    this.#file = file;
    this.#root = root;
    this.#all = file === null ? { version: VERSION, workspaces: {} } : read(file);
  }

  static memory() { return new Grants({ file: null, root: '' }); }

  static open({ root, env = process.env, home = os.homedir() }) {
    return new Grants({ file: grantsFile(env, home), root });
  }

  get file() { return this.#file; }

  #here() {
    return this.#all.workspaces[this.#root] ?? empty();
  }

  // true, false, or null for a question never answered.
  get mcp() { return this.#here().mcp ?? null; }
  server(name) { return this.#here().servers[name] ?? null; }
  tool(name) { return this.#here().tools[name] === true; }

  // true, false, or null when this exact definition was never answered.
  approval(name, fingerprint) {
    const said = this.#here().approvals?.[name];
    return said?.fingerprint === fingerprint ? said.allow : null;
  }

  recordApproval(name, fingerprint, allow) {
    const here = { ...empty(), ...this.#here() };
    here.approvals = { ...here.approvals, [name]: { fingerprint, allow } };
    this.#save(here);
  }

  // `scope` is 'mcp', 'server' or 'tool'; `name` is the server or tool name.
  record(scope, name, allow) {
    const here = { ...empty(), ...this.#here() };
    if (scope === 'mcp') here.mcp = allow;
    else if (scope === 'server') here.servers = { ...here.servers, [name]: allow };
    else if (scope === 'tool') here.tools = { ...here.tools, [name]: allow };
    else throw new Error(`unknown permission scope ${JSON.stringify(scope)}`);
    this.#save(here);
  }

  #save(here) {
    this.#all.workspaces[this.#root] = here;
    if (this.#file !== null) write(this.#file, this.#all);
  }
}

function read(file) {
  if (!fs.existsSync(file)) return { version: VERSION, workspaces: {} };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${file}: not valid JSON (${e.message}). Fix it or delete it to be asked again.`);
  }
  if (parsed?.version !== VERSION || typeof parsed.workspaces !== 'object' || parsed.workspaces === null) {
    throw new Error(`${file}: expected { "version": ${VERSION}, "workspaces": {...} }. Fix it or delete it to be asked again.`);
  }
  return parsed;
}

// Written whole, to a temporary file renamed over the old one, so a crash
// mid-write leaves the previous record rather than half of one.
function write(file, all) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: DIR_MODE });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(all, null, 2)}\n`, { mode: FILE_MODE });
  fs.renameSync(tmp, file);
}
