// The password for `peasant serve`.
//
// Whoever holds it can run commands as this user, so it is made here and not
// chosen: about 99 bits, in an alphabet without the characters that are easily
// confused, because it may be typed on a phone. It is kept between runs so that
// a browser stays signed in. Deleting the file signs every browser out.

import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from '../session/Store.js';

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const SHAPE = /^[a-z2-9]{5}(?:-[a-z2-9]{5}){3}$/;

export function tokenFile(env) { return path.join(dataDir(env), 'web-token'); }

export function accessToken(env) {
  const file = tokenFile(env);
  if (fs.existsSync(file)) {
    const token = fs.readFileSync(file, 'utf8').trim();
    if (!SHAPE.test(token)) throw new Error(`${file} does not hold an access token. Delete it and a new one is made.`);
    return token;
  }
  const group = () => Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  const token = Array.from({ length: 4 }, group).join('-');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${token}\n`, { mode: 0o600, flag: 'wx' });
  return token;
}

// Compared as hashes, which are the same length whatever was sent.
export function sameToken(given, token) {
  const hash = (s) => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(given), hash(token));
}
