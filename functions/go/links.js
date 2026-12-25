'use strict';

// What the app does: open a short link, and manage your own links.

const crypto = require('node:crypto');
const rules = require('./rules');
const { HttpError, badRequest, notFound, conflict } = require('./errors');

const PAGE_SIZE = 50;
const COUNT_TIMEOUT_MS = 1500;
const gone = () => new HttpError(410, 'gone', 'This link is no longer available');

const usable = (row) => row.link_status === 'active' && (Number(row.expires_ms) === 0 || Number(row.expires_ms) > Date.now());
const view = (row) => ({
  id: String(row.ROWID),
  alias: row.link_alias,
  url: row.target_url,
  status: row.link_status,
  clicks: Number(row.click_count),
  expires_at: Number(row.expires_ms) ? new Date(Number(row.expires_ms)).toISOString() : null,
  created_at: new Date(Number(row.created_ms)).toISOString(),
  expired: Number(row.expires_ms) !== 0 && Number(row.expires_ms) <= Date.now()
});
const cached = (row) => ({
  ROWID: String(row.ROWID), target_url: row.target_url, link_status: row.link_status, expires_ms: Number(row.expires_ms)
});

// Returns the address to send the visitor to.
async function open({ db, alias, ownHost, count }) {
  const name = rules.normaliseAlias(alias);
  if (!name) throw notFound();

  // The cached copy can be up to an hour old, so it's only good enough to say yes.
  // Anything else is checked in the Data Store.
  let link = await db.cache.get(name);
  if (!link || !link.ROWID || !usable(link)) {
    link = await db.byAlias(name);
    if (!link) throw notFound();
    if (!usable(link)) throw gone();
    await db.cache.set(name, cached(link));
  }

  // Check the address before counting, so a blocked link gets no clicks. It never changes
  // after the link is made.
  let target;
  try {
    target = rules.targetUrl(link.target_url, { ownHost });
  } catch {
    throw gone();
  }

  if (count) {
    // Counting returns the row as it is now. That also catches a link that was switched
    // off or has expired since it was cached.
    const result = await countInTime(db, String(link.ROWID));
    if (result.done) {
      if (!result.row || !usable(result.row)) {
        await db.cache.remove(name);
        throw gone();
      }
    }
  }
  return target;
}

// A visitor shouldn't wait for a slow counter, or see an error because of one.
async function countInTime(db, id) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, COUNT_TIMEOUT_MS, { done: false }); });
  const counting = db.countClick(id).then((row) => ({ done: true, row }), (err) => {
    console.error('click not counted:', err && err.statusCode, err && err.code);
    return { done: false };
  });
  try {
    return await Promise.race([counting, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function onlyFields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Send a JSON object');
  const extra = Object.keys(body).filter((key) => !allowed.includes(key));
  if (extra.length) throw badRequest(`Unknown field: ${extra[0].slice(0, 40)}`);
}

async function create({ db, body, ownHost }) {
  onlyFields(body, ['url', 'alias', 'expires_at']);
  const url = rules.targetUrl(body.url, { ownHost });
  const expiresMs = rules.expiry(body.expires_at);
  const custom = body.alias === undefined || body.alias === '' ? null : rules.customAlias(body.alias);

  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await db.store.add({
      link_alias: custom || rules.randomAlias(),
      target_url: url,
      owner_id: db.user.id,
      link_status: 'active',
      expires_ms: expiresMs,
      click_count: 0,
      create_token: crypto.randomUUID(),
      created_ms: Date.now()
    });
    if (row) return { status: 201, body: view(row) };
    if (custom) throw conflict('This alias is taken');
  }
  throw new Error('Could not find a free alias');
}

async function list({ db, query }) {
  const raw = query.get('page') ?? '1';
  if (!/^[1-9]\d{0,4}$/.test(raw)) throw badRequest('"page" must be a whole number from 1');
  const page = Number(raw);
  const rows = await db.store.list(db.user.id, (page - 1) * PAGE_SIZE, PAGE_SIZE + 1);
  return { links: rows.slice(0, PAGE_SIZE).map(view), page, has_more: rows.length > PAGE_SIZE };
}

async function get({ db, params }) {
  const row = await db.store.get(db.user.id, params.id);
  if (!row) throw notFound();
  return view(row);
}

// The address can't be changed. Otherwise a link that people already trust could be
// pointed somewhere else.
async function update({ db, params, body }) {
  onlyFields(body, ['status', 'expires_at']);
  if (body.status === undefined && body.expires_at === undefined) throw badRequest('Nothing to change');
  if (body.status !== undefined && !['active', 'disabled'].includes(body.status)) {
    throw badRequest('"status" must be one of: active, disabled');
  }
  const expiresMs = body.expires_at === undefined ? null : rules.expiry(body.expires_at);

  let row;
  if (expiresMs !== null) row = await db.store.setExpiry(db.user.id, params.id, expiresMs);
  if (body.status !== undefined && row !== null) row = await db.store.setStatus(db.user.id, params.id, body.status);
  if (!row) throw notFound();
  await db.cache.remove(row.link_alias);
  return view(row);
}

// Keeps the row, so nobody can take over an alias that is already printed somewhere.
async function remove({ db, params }) {
  const row = await db.store.get(db.user.id, params.id);
  if (!row) throw notFound();
  // Ignore an empty answer here. It means that the row was deleted already, perhaps by
  // this same request, because the SDK can send an update twice.
  await db.store.setStatus(db.user.id, params.id, 'deleted');
  await db.cache.remove(row.link_alias);
  return { status: 204 };
}

module.exports = { open, create, list, get, update, remove };
