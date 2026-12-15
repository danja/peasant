// The one list of providers.
//
// Everything that needs to know a provider exists reads it from here: the
// router, the config loader, the probe, and the guard test that binds this list
// to example.env. Adding a provider means adding a file to profiles/ and a line
// here, and the guard fails if those two disagree.

import groq from './profiles/groq.js';
import mistral from './profiles/mistral.js';
import cerebras from './profiles/cerebras.js';
import openrouter from './profiles/openrouter.js';
import google from './profiles/google.js';
import huggingface from './profiles/huggingface.js';
import nvidia from './profiles/nvidia.js';
import together from './profiles/together.js';
import opencode from './profiles/opencode.js';
import ollamaCloud from './profiles/ollama-cloud.js';
import kilo from './profiles/kilo.js';
import zai from './profiles/zai.js';
import ollama from './profiles/ollama.js';
import llamacpp from './profiles/llamacpp.js';
import anthropic from './profiles/anthropic.js';
import claudeCode from './profiles/claude-code.js';
import codex from './profiles/codex.js';
import { readCredential } from './Credentials.js';

export const PROFILES = Object.freeze([
  groq, mistral, cerebras, openrouter, google, huggingface,
  nvidia, together, opencode, ollamaCloud, kilo, zai, ollama, llamacpp, anthropic, claudeCode, codex,
]);

export const PROFILE_NAMES = Object.freeze(PROFILES.map((p) => p.name));

// The order used when PEASANT_PROVIDERS says nothing. Local servers are
// excluded: probing a port nobody is listening on costs a connection refusal on
// every start, for a provider most people do not run. Naming one explicitly
// turns it on.
export const DEFAULT_ORDER = Object.freeze(PROFILES.filter((p) => p.autoEnable).map((p) => p.name));

export function byName(name) {
  const p = PROFILES.find((x) => x.name === name);
  if (!p) {
    throw new Error(`unknown provider ${JSON.stringify(name)}. Known: ${PROFILE_NAMES.join(', ')}`);
  }
  return p;
}

// Resolves a profile against config: the base URL and model may be overridden
// per provider, and a provider with no key is not usable.
//
// `deps` exists so tests can supply a clock and a file reader without writing
// credential files into a real home directory.
export function configure(profile, env, deps = {}) {
  let key = env[profile.keyVar] ?? '';
  let extraHeaders = profile.headers(env);
  let problem = null;

  // A credential another tool already holds, when no key was given explicitly.
  // An explicit key always wins: it is a deliberate act, and the same rule
  // Env.js applies to a real environment variable over a file.
  if (key === '' && profile.credentialFile) {
    const found = readCredential(profile.credentialFile, deps);
    if (found.problem) {
      // Not thrown. The file belongs to another program, and one unreadable
      // login must not stop the providers that are fine.
      problem = found.problem;
    } else {
      key = found.token;
      extraHeaders = { ...extraHeaders, ...found.headers };
    }
  }

  return {
    profile,
    name: profile.name,
    key,
    // A local server has no account, so an empty key is not a reason to skip it.
    usable: profile.requiresKey ? key !== '' : true,
    // Why it is unusable, when the answer is more interesting than "no key set".
    problem,
    baseUrl: env[profile.baseUrlVar] || profile.baseUrl,
    model: env[profile.modelVar] || null,
    contextWindow: contextWindowOf(profile, env),
    extraHeaders,
    extraBody: profile.body(env),
  };
}

// A window the user has stated, or null. A value that is not a positive whole
// number is peasant's own configuration being wrong, so it throws: read as
// "unset" it would switch compaction off, and the conversation would grow
// until the server silently cut the front of it away.
function contextWindowOf(profile, env) {
  if (!profile.contextWindowVar) return null;
  const raw = (env[profile.contextWindowVar] ?? '').trim();
  if (raw === '') return null;
  if (!/^[1-9][0-9]*$/.test(raw)) {
    throw new Error(`${profile.contextWindowVar}=${JSON.stringify(raw)}: expected a whole number of tokens`);
  }
  return Number(raw);
}

// Picks a model from what /models actually listed.
//
// An explicit override wins and is never second-guessed -- if someone names a
// model the catalogue does not list, that is between them and the provider.
// Otherwise the profile's preferences are tried in order against the chat
// models only. There is no final fallback to "the first one": on Groq that
// would select an Arabic text-to-speech model, and the failure would surface
// several layers away as an unhelpful completion.
export function selectModel(profile, ids, override = null) {
  if (override) return override;

  const chat = ids.filter((id) => !profile.nonChat.some((re) => re.test(id)));
  for (const re of profile.prefer) {
    const hit = chat.find((id) => re.test(id));
    if (hit) return hit;
  }
  throw new Error(
    `no model on ${profile.name} matched a preference. Set ${profile.modelVar} to one of: ` +
    `${chat.slice(0, 20).join(', ')}${chat.length > 20 ? ', ...' : ''}` +
    `${chat.length === 0 ? '(no chat models in the catalogue at all)' : ''}`,
  );
}

// The configured order, as PEASANT_PROVIDERS gives it. A name that matches no
// profile is an error rather than a warning: a typo here silently halves the
// failover pool, and the symptom is "it stalls sometimes".
export function resolveOrder(env, deps = {}) {
  const raw = (env.PEASANT_PROVIDERS ?? '').trim();
  const names = raw === '' ? DEFAULT_ORDER : raw.split(',').map((s) => s.trim()).filter(Boolean);

  const seen = new Set();
  for (const n of names) {
    byName(n);
    if (seen.has(n)) throw new Error(`provider ${n} listed twice in PEASANT_PROVIDERS`);
    seen.add(n);
  }
  return names.map((n) => configure(byName(n), env, deps));
}
