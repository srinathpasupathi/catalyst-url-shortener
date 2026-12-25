'use strict';

// The only file that talks to Catalyst.

const { zcAuth, UserManagement } = require('@zcatalyst/auth');
const { Cache } = require('@zcatalyst/cache');
const { Datastore } = require('@zcatalyst/datastore');
const { unauthorized } = require('./errors');

const CACHE_HOURS = 1; // whole hours only, so this is the shortest there is

// For visitors who open a short link. Nobody is signed in, so this needs admin scope.
// It gives the caller only what a redirect needs.
async function connectPublic(req) {
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const { byAlias, countClick } = createStore(new Datastore(app));
  return { byAlias, countClick, cache: createCache(new Cache(app)) };
}

// For the dashboard. Throws 401 if nobody is signed in.
async function connectUser(req) {
  const user = await currentUser(req);
  // Admin scope, because Data Store permissions are per table and role. They can't say
  // "only your own links". The owner_id conditions below do that.
  const app = await zcAuth.init(req, { scope: 'admin' });
  return { user, store: createStore(new Datastore(app)), cache: createCache(new Cache(app)) };
}

async function currentUser(req) {
  let user;
  try {
    // User scope makes the SDK refuse a request that carries no user credentials.
    const app = await zcAuth.init(req, { scope: 'user' });
    user = await new UserManagement(app).getCurrentUser();
  } catch (err) {
    // The SDK throws one of these two when the request has no user credentials. If the
    // API turns the credentials down, the SDK rejects with that response's status code.
    const missing = ['app/AUTH_ERROR', 'app/INVALID_CREDENTIAL'].includes(err.code);
    if (missing || err.statusCode === 401 || err.statusCode === 403) throw unauthorized();
    throw err;
  }
  if (!user || !user.user_id || !user.email_id || user.status !== 'ACTIVE') throw unauthorized();
  return { id: String(user.user_id), email: String(user.email_id).toLowerCase() };
}

// ZCQL has no bound parameters, so nothing reaches a query string unless it is made of
// these characters. The long address never goes into ZCQL. It only travels as JSON.
function quote(value) {
  const string = String(value);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(string)) throw new Error('Refused to put this value in a query');
  return `'${string}'`;
}

function createStore(datastore) {
  const run = async (sql) => ((await datastore.executeZCQLQuery(sql)) || []).map((row) => row.Links);
  const LIVE = "link_status IN ('active','disabled')"; // everything except deleted
  const mine = (ownerId, id) => `ROWID = ${quote(id)} AND owner_id = ${quote(ownerId)} AND ${LIVE}`;
  const byAlias = async (alias) => (await run(`SELECT * FROM Links WHERE link_alias = ${quote(alias)} LIMIT 1,1`))[0] || null;

  return {
    byAlias,

    // Adds one inside the database. Keep link_alias unique: the counter depends on it.
    // The status condition is a filter, not a lock. A click in the same moment as the off
    // switch may still go through, which does no harm. Returns the row, or null.
    countClick: async (id) => (await run(
      `UPDATE Links SET click_count = click_count + 1 WHERE ROWID = ${quote(id)} AND link_status = 'active'`
    ))[0] || null,

    // LIMIT counts from 1, so the first page starts at 1.
    list: (ownerId, offset, limit) => run(
      `SELECT * FROM Links WHERE owner_id = ${quote(ownerId)} AND ${LIVE} ` +
      `ORDER BY created_ms DESC LIMIT ${Number(offset) + 1},${Number(limit)}`
    ),
    get: async (ownerId, id) => (await run(`SELECT * FROM Links WHERE ${mine(ownerId, id)} LIMIT 1,1`))[0] || null,

    // link_alias is unique, so the database decides who gets an alias. Returns null if it
    // is taken. The SDK can send an insert twice when the connection drops, and then the
    // error is about our own row. create_token tells the two cases apart.
    add: async (row) => {
      try {
        return await datastore.table('Links').insertRow(row);
      } catch (err) {
        const existing = await byAlias(row.link_alias);
        if (!existing) throw err;
        return existing.create_token === row.create_token ? existing : null;
      }
    },

    // Both return the changed row, or null if the link isn't yours or is deleted.
    setStatus: async (ownerId, id, status) => (await run(
      `UPDATE Links SET link_status = ${quote(status)} WHERE ${mine(ownerId, id)}`
    ))[0] || null,
    setExpiry: async (ownerId, id, expiresMs) => (await run(
      `UPDATE Links SET expires_ms = ${Number(expiresMs)} WHERE ${mine(ownerId, id)}`
    ))[0] || null
  };
}

// The cache only saves a query. If it fails, log it and go on without it.
function createCache(component) {
  const segment = component.segment(); // the default segment
  const key = (alias) => `link:${alias}`; // at most 50 characters, and an alias has at most 32
  const quietly = async (what, action) => {
    try {
      return await action();
    } catch (err) {
      console.error(`cache ${what} failed:`, err && err.statusCode, err && err.code);
      return null;
    }
  };
  return {
    get: (alias) => quietly('read', async () => {
      const value = await segment.getValue(key(alias));
      return value ? JSON.parse(value) : null;
    }),
    // update() also adds a key that isn't there yet.
    set: (alias, link) => quietly('write', () => segment.update(key(alias), JSON.stringify(link), CACHE_HOURS)),
    remove: (alias) => quietly('delete', () => segment.delete(key(alias)))
  };
}

module.exports = { connectUser, connectPublic, quote };
