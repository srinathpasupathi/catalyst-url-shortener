'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../functions/go/rules');
const { quote } = require('../functions/go/catalyst');

const refused = (url, options) => assert.throws(() => rules.targetUrl(url, { env: {}, ...options }), { status: 400 }, String(url));

test('only http and https addresses are accepted', () => {
  for (const url of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\nscript:alert(1)', 'java\tscript:alert(1)',
    ' javascript:alert(1)', '\u0001javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:x',
    'file:///etc/passwd', 'ftp://example.com/', 'blob:https://example.com/x', 'view-source:https://example.com',
    'intent://example.com#Intent;end', 'mailto:a@example.com']) refused(url);
});

test('addresses that try to fool a reader or a parser are refused', () => {
  for (const url of ['//example.com', '/path', 'example.com', 'https:\\\\example.com', 'https://example.com\\@evil.example',
    'https://bank.example@evil.example/', 'https://user:pass@example.com/', 'https://exam ple.com',
    'https://example.com/\r\nSet-Cookie: a=b', 'https://', '', '   ', null, undefined, 7, ['https://example.com'], {}]) refused(url);
});

test('addresses inside a network are refused, in every notation', () => {
  for (const url of ['http://localhost/', 'http://LOCALHOST:3000/', 'http://app.localhost/', 'http://localhost./', 'http://127.0.0.1/',
    'http://127.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://0177.0.0.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/',
    'http://169.254.169.254/latest/meta-data/', 'http://10.0.0.1/', 'http://8.8.8.8/', 'http://intranet/', 'http://printer.local/',
    'http://db.internal/', 'http://１２７.０.０.１/']) refused(url);
});

test('normal addresses pass and come out as the parser reads them', () => {
  const ok = (url, expected = url) => assert.equal(rules.targetUrl(url, { env: {} }), expected);
  ok('https://example.com/a?b=c&d=%20#e');
  ok('http://example.com:8080/');
  ok('  HTTPS://EXAMPLE.com  ', 'https://example.com/');
  ok('https://example.com/caf\u00e9', 'https://example.com/caf%C3%A9');
  ok('https://notlocalhost.com/');
  ok('https://example.com/?next=javascript:alert(1)');
});

test('an address has at most 2048 characters, also after encoding', () => {
  const start = 'https://example.com/';
  assert.equal(rules.targetUrl(start + 'a'.repeat(2048 - start.length), { env: {} }).length, 2048);
  refused(start + 'a'.repeat(2049 - start.length));
  refused(start + '\u00e9'.repeat(1000));
});

test('links back to this service and to blocked hosts are refused', () => {
  refused('https://short.example/go', { ownHost: 'short.example' });
  refused('https://SHORT.example:8443/go', { ownHost: 'Short.example:443' });
  const env = { BLOCKED_HOSTS: 'evil.example, other.example' };
  refused('https://evil.example/', { env });
  refused('https://www.evil.example./', { env });
  assert.ok(rules.targetUrl('https://notevil.example/', { env }));
});

test('ALLOWED_HOSTS limits links to your own sites', () => {
  const env = { ALLOWED_HOSTS: 'example.com' };
  assert.ok(rules.targetUrl('https://example.com/', { env }));
  assert.ok(rules.targetUrl('https://docs.example.com/', { env }));
  for (const url of ['https://example.com.evil.example/', 'https://badexample.com/', 'https://example.org/']) refused(url, { env });
});

test('aliases: lower case, 3 to 32 characters, no reserved words', () => {
  assert.equal(rules.customAlias(' Summer-Sale '), 'summer-sale');
  assert.equal(rules.customAlias('a'.repeat(32)).length, 32);
  for (const alias of ['ab', 'a'.repeat(33), '-abc', 'abc-', 'a b', 'a/b', '../x', 'a.b', "a'b", 'caf\u00e9', 'api', 'API', 'login', '', 5, null]) {
    assert.throws(() => rules.customAlias(alias), { status: 400 }, String(alias));
  }
  const random = new Set(Array.from({ length: 500 }, () => rules.randomAlias()));
  assert.equal(random.size, 500);
  for (const alias of random) assert.equal(rules.customAlias(alias), alias);
});

test('an expiry needs a real date, a time zone, and the future', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  assert.equal(rules.expiry('2027-01-01T02:00:00+01:00', now), now + 3600e3);
  for (const empty of [undefined, null, '']) assert.equal(rules.expiry(empty, now), 0);
  for (const value of ['2027-02-01', '2027-02-01T10:00', 'tomorrow', '2027-13-01T00:00:00Z', '2027-01-01T00:00:00Z', '2026-12-31T23:59:59Z', 1900000000000, true]) {
    assert.throws(() => rules.expiry(value, now), { status: 400 }, String(value));
  }
});

test('quote refuses anything that could end a string in a query', () => {
  assert.equal(quote('summer-sale'), "'summer-sale'");
  for (const value of ["a' OR '1'='1", 'a b', 'a\\', '', 'a"', 'a;b', 'a\n', 'a'.repeat(65), null + "'"]) assert.throws(() => quote(value));
});
