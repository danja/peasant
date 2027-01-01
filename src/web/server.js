// The HTTP side of `peasant serve`: a page, a stream of events, and five things
// a browser can ask for.
//
// The page is public and holds nothing. Everything else needs the token, in an
// Authorization header and never a cookie: another site can make a browser send
// a cookie, and a cookie is shared by every port on the machine.

import fs from 'node:fs';
import http from 'node:http';
import { sameToken } from './token.js';

const PAGE = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/page.js', ['page.js', 'text/javascript; charset=utf-8']],
  ['/page.css', ['page.css', 'text/css; charset=utf-8']],
].map(([url, [file, type]]) => [url, { type, body: fs.readFileSync(new URL(`page/${file}`, import.meta.url)) }]));

const HEADERS = {
  'cache-control': 'no-store',
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

// A pasted file fits; an endless body does not.
const MAX_BODY = 1024 * 1024;
// A browser that has stopped reading is dropped. It is sent the log again when
// it returns.
const MAX_UNREAD = 32 * 1024 * 1024;

// `control` does the work:
//   send(text), answer(id, choice), interrupt()   false when it came too late
//   sessions()                                    those kept for this workspace
//   open(id)                                      an id from that list, or null for a new one
// `onClient(address)` is called for each browser that signs in.
export function createWebServer({ channel, token, control, onClient = () => {} }) {
  const actions = {
    '/send': ({ text }) => typeof text === 'string' && text.trim() !== '' && control.send(text.trim()),
    '/answer': ({ id, choice }) => control.answer(id, choice),
    '/interrupt': () => control.interrupt(),
    '/open': ({ id }) => control.open(id),
  };

  async function handle(req, res) {
    const { pathname } = new URL(req.url, 'http://peasant');
    if (req.method === 'GET' && PAGE.has(pathname)) {
      const { type, body } = PAGE.get(pathname);
      res.writeHead(200, { ...HEADERS, 'content-type': type });
      return res.end(body);
    }

    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!given || !sameToken(given, token)) return reply(res, 401, { error: 'the access token is missing or wrong' });

    if (req.method === 'GET' && pathname === '/events') {
      onClient(req.socket.remoteAddress);
      res.writeHead(200, { ...HEADERS, 'content-type': 'application/x-ndjson; charset=utf-8' });
      const leave = channel.subscribe((event) => {
        res.write(`${JSON.stringify(event)}\n`);
        if (res.writableLength > MAX_UNREAD) res.destroy();
      });
      res.on('close', leave);
      return undefined;
    }
    if (req.method === 'GET' && pathname === '/sessions') return reply(res, 200, control.sessions());

    if (req.method === 'POST' && Object.hasOwn(actions, pathname)) {
      const body = await readJson(req);
      if (body === null) return reply(res, 400, { error: `expected a JSON object of at most ${MAX_BODY} bytes` });
      return actions[pathname](body)
        ? reply(res, 200, { ok: true })
        : reply(res, 409, { error: 'peasant was not waiting for that' });
    }
    return reply(res, 404, { error: 'not found' });
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) res.destroy();
      else reply(res, 500, { error: e.message });
    });
  });
}

function reply(res, status, value) {
  res.writeHead(status, { ...HEADERS, 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
}

// Null for anything but a JSON object of acceptable size.
async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return value !== null && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}
