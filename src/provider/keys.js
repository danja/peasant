// Keeping provider keys away from other people's processes.
//
// An exported key is inherited by everything peasant starts unless something
// takes it out. This covers the environment only: a command can still read a
// file the user can read.

import { PROFILES } from './ProfileRegistry.js';

export const KEY_VARS = Object.freeze([...new Set(PROFILES.map((p) => p.keyVar).filter(Boolean))]);

export function withoutKeys(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !KEY_VARS.includes(name)));
}
