'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp } = require('./helpers');

let app;
test.beforeEach(async (t) => {
  t.mock.method(console, 'error', () => {});
  delete process.env.BLOCKED_HOSTS;
  delete process.env.ALLOWED_HOSTS;
  app = await startApp();
});
test.afterEach(() => app.stop());

const URL1 = 'https://example.com/page?a=1&b=2';
const make = async (body = {}, user = 'alice') => {
  const res = await app.call(user, 'POST', '/links', { url: URL1, ...body });
  assert.equal(res.status, 201, res.text);
  return res.body;
};
const rows = () => app.fake.tables.Links;
const isInsert = (c) => c.method === 'POST' && c.path === '/table/Links/row';
const isCount = (c) => c.path === '/query' && c.body.query.includes('click_count + 1');
const isStatus = (c) => c.path === '/query' && c.body.query.startsWith('UPDATE Links SET link_status');
const isCache = (c) => c.path === '/cache';

test('make a link, open it without signing in, see the click', async () => {
  const link = await make();
  assert.match(link.alias, /^[a-z0-9]{7}$/);
  assert.equal(link.clicks, 0);
  assert.equal(link.expires_at, null);
  const res = await app.visit(link.alias);
  assert.equal(res.status, 302);
  assert.equal(res.location, URL1);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal((await app.call('alice', 'GET', `/links/${link.id}`)).body.clicks, 1);
});

test('a custom alias works in any case, and only once', async () => {
  await make({ alias: 'Summer-Sale' });
  assert.equal((await app.visit('SUMMER-sale')).status, 302);
  const second = await app.call('bob', 'POST', '/links', { url: 'https://example.org/', alias: 'summer-SALE' });
  assert.equal(second.status, 409);
  assert.equal((await app.visit('summer-sale')).location, URL1);
});

test('eight people who want the same alias at once: one gets it', async () => {
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    app.call(i % 2 ? 'alice' : 'bob', 'POST', '/links', { url: `https://example.com/${i}`, alias: 'launch' })));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409, 409, 409, 409, 409, 409]);
  assert.equal(rows().length, 1);
  assert.equal((await app.visit('launch')).location, results.find((r) => r.status === 201).body.url);
});

test('an insert that the SDK sends twice is not reported as a taken alias', async () => {
  app.fake.failNext(isInsert, { drop: true });
  const link = await make({ alias: 'launch' });
  assert.equal(link.alias, 'launch');
  assert.equal(app.fake.log.filter(isInsert).length, 2, 'the SDK did send it twice');
  assert.equal(rows().length, 1);
});

test('a random alias that is taken is replaced by another one', async () => {
  const crypto = require('node:crypto');
  const real = crypto.randomInt;
  let calls = 0;
  crypto.randomInt = (max) => (++calls <= 14 ? 0 : real(max)); // the first two aliases are equal
  try {
    const first = await make();
    const second = await make();
    assert.equal(first.alias, 'aaaaaaa');
    assert.notEqual(second.alias, first.alias);
  } finally {
    crypto.randomInt = real;
  }
});

test('40 clicks at the same moment are all counted', async () => {
  const link = await make();
  const results = await Promise.all(Array.from({ length: 40 }, () => app.visit(link.alias)));
  assert.ok(results.every((r) => r.status === 302));
  assert.equal(rows()[0].click_count, '40');
});

test('HEAD follows the link without counting', async () => {
  const link = await make();
  const res = await app.visit(link.alias, 'HEAD');
  assert.equal(res.status, 302);
  assert.equal(res.location, URL1);
  assert.equal(rows()[0].click_count, '0');
});

test('the second visit does not read the table again', async () => {
  const link = await make();
  const reads = () => app.fake.log.filter((c) => c.path === '/query' && c.body.query.startsWith('SELECT')).length;
  await app.visit(link.alias);
  const before = reads();
  assert.equal((await app.visit(link.alias)).status, 302);
  assert.equal(reads(), before);
});

test('a visitor still gets there when the counter, or the cache, is broken', async () => {
  const link = await make();
  app.fake.failNext(isCount);
  assert.equal((await app.visit(link.alias)).location, URL1);
  app.fake.failNext(isCache);
  app.fake.failNext(isCache);
  assert.equal((await app.visit(link.alias)).location, URL1);
  assert.equal(rows()[0].click_count, '1');
});

test('a visitor does not wait for a counter that hangs', { timeout: 10000 }, async () => {
  const { open } = require('../functions/go/links');
  const link = { ROWID: '1', target_url: URL1, link_status: 'active', expires_ms: 0 };
  const db = { cache: { get: async () => link }, countClick: () => new Promise(() => {}) };
  assert.equal(await open({ db, alias: 'launch', ownHost: '', count: true }), URL1);
});

test('switched off, expired and deleted links give 410, unknown ones 404', async () => {
  const link = await make({ alias: 'launch', expires_at: new Date(Date.now() + 3600e3).toISOString() });
  const url = `/links/${link.id}`;
  assert.equal((await app.visit('launch')).status, 302);

  assert.equal((await app.call('alice', 'PATCH', url, { status: 'disabled' })).body.status, 'disabled');
  assert.equal((await app.visit('launch')).status, 410);
  assert.equal((await app.call('alice', 'PATCH', url, { status: 'active' })).status, 200);
  assert.equal((await app.visit('launch')).status, 302);

  rows()[0].expires_ms = String(Date.now() - 1);
  app.fake.cache.clear();
  assert.equal((await app.visit('launch')).status, 410);
  assert.equal((await app.call('alice', 'GET', url)).body.expired, true);
  const cleared = await app.call('alice', 'PATCH', url, { expires_at: null });
  assert.equal(cleared.body.expires_at, null);
  assert.equal((await app.visit('launch')).status, 302);

  const clicks = rows()[0].click_count;
  assert.equal((await app.call('alice', 'DELETE', url)).status, 204);
  assert.equal((await app.visit('launch')).status, 410);
  assert.equal(rows()[0].click_count, clicks, 'a dead link is not counted');
  for (const alias of ['nothing-here', 'x', '', 'a/b', "a'b", '%27', 'server']) assert.equal((await app.visit(alias)).status, 404, alias);
});

test('an old cached copy cannot bring back a link that was switched off or has expired', async () => {
  const link = await make({ alias: 'launch' });
  await app.visit('launch');
  const [[key, old]] = app.fake.cache;
  for (const body of [{ status: 'disabled' }, { status: 'active' }]) await app.call('alice', 'PATCH', `/links/${link.id}`, body);
  rows()[0].link_status = 'disabled';
  app.fake.cache.set(key, old); // a slow request wrote it back
  assert.equal((await app.visit('launch')).status, 410);
  assert.equal(rows()[0].click_count, '1', 'a click on a dead link is not counted');
  assert.equal(app.fake.cache.size, 0);

  Object.assign(rows()[0], { link_status: 'active', expires_ms: '1' });
  app.fake.cache.set(key, old);
  assert.equal((await app.visit('launch')).status, 410);
});

test('expiry and the off switch work without the counter', async () => {
  const link = await make({ alias: 'launch', expires_at: new Date(Date.now() + 3600e3).toISOString() });
  await app.visit('launch', 'HEAD');
  const [[key, entry]] = app.fake.cache;
  // The link expires while it is cached. HEAD never counts, so only the date can stop it.
  rows()[0].expires_ms = '1';
  app.fake.cache.set(key, { ...entry, value: JSON.stringify({ ...JSON.parse(entry.value), expires_ms: 1 }) });
  assert.equal((await app.visit('launch', 'HEAD')).status, 410);
  rows()[0].expires_ms = '0';
  await app.call('alice', 'PATCH', `/links/${link.id}`, { status: 'disabled' });
  assert.equal((await app.visit('launch', 'HEAD')).status, 410);
  app.fake.failNext(isCount);
  assert.equal((await app.visit('launch')).status, 410);
});

test('a cached copy that says no is checked against the table', async () => {
  await make({ alias: 'launch' });
  await app.visit('launch');
  const [[key, entry]] = app.fake.cache;
  app.fake.cache.set(key, { ...entry, value: JSON.stringify({ ...JSON.parse(entry.value), link_status: 'disabled' }) });
  assert.equal((await app.visit('launch')).status, 302);
  app.fake.cache.set(key, { ...entry, value: 'not json' });
  assert.equal((await app.visit('launch')).status, 302);
});

test('a deleted alias cannot be taken over', async () => {
  const link = await make({ alias: 'launch' });
  await app.call('alice', 'DELETE', `/links/${link.id}`);
  assert.equal((await app.call('bob', 'POST', '/links', { url: URL1, alias: 'launch' })).status, 409);
  assert.equal((await app.call('alice', 'GET', `/links/${link.id}`)).status, 404);
  assert.equal((await app.call('alice', 'PATCH', `/links/${link.id}`, { status: 'active' })).status, 404);
  assert.deepEqual((await app.call('alice', 'GET', '/links')).body.links, []);
});

test('a delete that the SDK sends twice still answers 204', async () => {
  const link = await make();
  app.fake.failNext(isStatus, { drop: true });
  assert.equal((await app.call('alice', 'DELETE', `/links/${link.id}`)).status, 204);
  assert.equal(rows()[0].link_status, 'deleted');
});

test('unsafe addresses never become links, and never leave as a redirect', async () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,x', '//evil.example', 'http://127.0.0.1/', 'https://a@evil.example/']) {
    assert.equal((await app.call('alice', 'POST', '/links', { url })).status, 400, url);
  }
  assert.equal(rows().length, 0);

  // Even if a bad address gets into the table or the cache some other way.
  await make({ alias: 'launch' });
  rows()[0].target_url = 'javascript:alert(1)';
  const res = await app.visit('launch');
  assert.equal(res.status, 410);
  assert.equal(res.location, null);
  assert.equal(rows()[0].click_count, '0', 'a refused address is not counted');
});

test('odd paths get a 404, not a crash', async () => {
  const http = require('node:http');
  const { createHandler } = require('../functions/go/app');
  const handler = createHandler({ connectPublic: async () => ({ cache: {}, byAlias: async () => null }) });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const raw of ['//[', '//', '//evil.example/api/me']) {
      const status = await new Promise((resolve, reject) => {
        http.get({ port: server.address().port, host: '127.0.0.1', path: raw, agent: false }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
      });
      assert.equal(status, 404, raw);
    }
  } finally {
    server.close();
  }
});

test('a host that is blocked later stops working at once', async () => {
  await make({ alias: 'launch' });
  assert.equal((await app.visit('launch')).status, 302);
  process.env.BLOCKED_HOSTS = 'example.com';
  assert.equal((await app.visit('launch')).status, 410);
});

test('the address of a link cannot be changed', async () => {
  const link = await make();
  for (const body of [{ url: 'https://evil.example/' }, { alias: 'other' }, { owner_id: '502' }, { click_count: 9 }, { status: 'deleted' }, {}, [], null]) {
    assert.equal((await app.call('alice', 'PATCH', `/links/${link.id}`, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await app.call('alice', 'POST', '/links', { url: URL1, click_count: 5 })).status, 400);
  assert.equal(rows()[0].target_url, URL1);
});

test('you only see and change your own links', async () => {
  const link = await make();
  const url = `/links/${link.id}`;
  const before = JSON.stringify(rows());
  assert.deepEqual((await app.call('bob', 'GET', '/links')).body.links, []);
  for (const [method, body] of [['GET'], ['PATCH', { status: 'disabled' }], ['PATCH', { expires_at: null }], ['DELETE']]) {
    const res = await app.call('bob', method, url, body);
    assert.equal(res.status, 404, method);
    assert.equal(res.text, (await app.call('bob', method, '/links/999999', body)).text, 'looks like a link that does not exist');
  }
  assert.equal(JSON.stringify(rows()), before);
});

test('every API route needs a sign-in', async () => {
  const link = await make();
  for (const [method, url, body] of [['GET', '/me'], ['GET', '/links'], ['POST', '/links', { url: URL1 }], ['GET', `/links/${link.id}`],
    ['PATCH', `/links/${link.id}`, { status: 'disabled' }], ['DELETE', `/links/${link.id}`]]) {
    for (const user of [undefined, 'nobody', 'gone']) assert.equal((await app.call(user, method, url, body)).status, 401, `${user} ${method} ${url}`);
  }
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].link_status, 'active');
});

test('the list is newest first and shows 50 per page', async () => {
  for (let i = 1; i <= 51; i++) {
    app.fake.insert('Links', { link_alias: `link-${i}`, target_url: URL1, owner_id: '501', link_status: 'active', expires_ms: 0, click_count: 0, create_token: 'x', created_ms: i });
  }
  const first = (await app.call('alice', 'GET', '/links')).body;
  assert.equal(first.links.length, 50);
  assert.equal(first.links[0].alias, 'link-51');
  assert.equal(first.has_more, true);
  const second = (await app.call('alice', 'GET', '/links?page=2')).body;
  assert.equal(first.links[49].alias, 'link-2');
  assert.deepEqual(second.links.map((l) => l.alias), ['link-1']);
  assert.equal(second.has_more, false);
  for (const page of ['0', '-1', 'x', '1.5', '']) assert.equal((await app.call('alice', 'GET', `/links?page=${page}`)).status, 400, page);
});

test('bad requests get a clear answer and leak nothing', async () => {
  assert.equal((await app.call('alice', 'POST', '/links', '{bad')).status, 400);
  assert.equal((await app.call('alice', 'POST', '/links', JSON.stringify({ url: 'x'.repeat(9000) }))).status, 413);
  assert.equal((await app.call('alice', 'POST', '/links', '{}', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await app.call('alice', 'PUT', '/links')).status, 405);
  assert.equal((await app.call('alice', 'GET', '/nope')).status, 404);
  assert.equal((await app.visit('launch', 'POST')).status, 405);
  app.fake.failNext((c) => c.path === '/query');
  const res = await app.call('alice', 'GET', '/links');
  assert.equal(res.status, 500);
  assert.doesNotMatch(res.text, /FAKE|Injected|Links/);
});

test('every SDK component is given the app', () => {
  const dir = path.join(__dirname, '../functions/go');
  let found = 0;
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.js'))) {
    const code = fs.readFileSync(path.join(dir, file), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    if (file !== 'catalyst.js') assert.doesNotMatch(code, /@zcatalyst\//, `${file} must not use the SDK`);
    for (const [call] of code.matchAll(/new (?:Datastore|UserManagement|Cache)\b\s*(?:\([^)]*\))?/g)) {
      found++;
      assert.match(call, /\(app\)$/, `${file}: ${call}`);
    }
  }
  assert.equal(found, 5);
});

test('the README lists every column that the code uses', () => {
  const readme = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8');
  for (const [name, { type, unique, mandatory }] of Object.entries(require('../schema.json').Links)) {
    const row = `| \`${name}\` | ${type} | ${mandatory ? 'yes' : 'no'} | ${unique ? 'yes' : 'no'} |`;
    assert.ok(readme.includes(row), row);
  }
});
