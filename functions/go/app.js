'use strict';

// HTTP: routing, body parsing and replies.

const links = require('./links');
const { HttpError, badRequest, notFound } = require('./errors');

const MAX_BODY_BYTES = 8 * 1024;
const SAFE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

// Everything under /api needs a signed-in user. IDs are digits only.
const routes = [
  ['GET', /^\/api\/me$/, async ({ db }) => ({ user: db.user })],
  ['GET', /^\/api\/links$/, links.list],
  ['POST', /^\/api\/links$/, links.create],
  ['GET', /^\/api\/links\/(?<id>\d{1,19})$/, links.get],
  ['PATCH', /^\/api\/links\/(?<id>\d{1,19})$/, links.update],
  ['DELETE', /^\/api\/links\/(?<id>\d{1,19})$/, links.remove]
];

function createHandler({ connectUser, connectPublic }) {
  return async function handler(req, res) {
    const url = new URL(`http://localhost${req.url}`);
    const path = url.pathname.replace(/^\/server\/go(?=\/|$)/, '').replace(/\/+$/, '') || '/';
    const isApi = path === '/api' || path.startsWith('/api/');
    try {
      if (isApi) {
        const result = await callApi(req, path, url.searchParams, connectUser);
        return typeof result.status === 'number' ? json(res, result.status, result.body) : json(res, 200, result);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        throw new HttpError(405, 'method_not_allowed', 'This address does not support that method');
      }
      const target = await links.open({
        db: await connectPublic(req),
        alias: path.slice(1),
        ownHost: req.headers.host || '',
        count: req.method === 'GET'
      });
      // 302 with no-store: a browser that remembered the redirect would skip the click
      // count, the expiry and the off switch.
      res.writeHead(302, { ...SAFE_HEADERS, Location: target });
      return res.end();
    } catch (err) {
      const known = err instanceof HttpError;
      // SDK rejections are plain objects with statusCode, code and message, not always Errors.
      // Log those fields only: some SDK errors carry the request headers.
      if (!known) console.error('go failed:', err && err.statusCode, err && err.code, err && err.message);
      const status = known ? err.status : 500;
      const message = known ? err.message : 'Something went wrong. Try again';
      if (isApi) return json(res, status, { error: known ? err.code : 'server_error', message });
      res.writeHead(status, { ...SAFE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(req.method === 'HEAD' ? undefined : `${message}\n`);
    }
  };
}

async function callApi(req, path, query, connectUser) {
  const onPath = routes.filter(([, pattern]) => pattern.test(path));
  if (!onPath.length) throw notFound();
  const route = onPath.find(([method]) => method === req.method);
  if (!route) throw new HttpError(405, 'method_not_allowed', 'This address does not support that method');
  const [, pattern, handler] = route;
  const db = await connectUser(req);
  const body = req.method === 'POST' || req.method === 'PATCH' ? await readJson(req) : undefined;
  return handler({ db, body, query, params: pattern.exec(path).groups || {}, ownHost: req.headers.host || '' });
}

async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new HttpError(415, 'unsupported_media_type', 'Send Content-Type: application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw new HttpError(413, 'too_large', 'The body is too large');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw badRequest('The body is not valid JSON');
  }
}

function json(res, status, body) {
  if (body === undefined) {
    res.writeHead(status, SAFE_HEADERS);
    return res.end();
  }
  res.writeHead(status, { ...SAFE_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
  return res.end(JSON.stringify(body));
}

module.exports = { createHandler };
