'use strict';

// What counts as a valid alias, address and date. No Catalyst code here.

const crypto = require('node:crypto');
const net = require('node:net');
const { badRequest } = require('./errors');

const MAX_URL = 2048;
// Words that are routes, or that could make a link look official.
const RESERVED = new Set(['api', 'server', 'admin', 'login', 'signin', 'signup', 'logout', 'account',
  'support', 'help', 'security', 'billing', 'static', 'assets', 'robots', 'favicon', 'well-known']);
// No 0, o, 1, l, i: people read these out loud.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

function randomAlias(length = 7) {
  return Array.from({ length }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
}

// Aliases are stored in lower case, so "Sale" and "sale" are the same link.
// Returns null for anything that can't be an alias.
function normaliseAlias(value) {
  if (typeof value !== 'string') return null;
  const alias = value.toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]{1,30})[a-z0-9]$/.test(alias) ? alias : null;
}

function customAlias(value) {
  const alias = normaliseAlias(typeof value === 'string' ? value.trim() : value);
  if (!alias) throw badRequest('"alias" needs 3 to 32 letters, digits or hyphens, and no hyphen at either end');
  if (RESERVED.has(alias)) throw badRequest('This alias is reserved');
  return alias;
}

const hostList = (value) => String(value || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
const matches = (host, list) => list.some((entry) => host === entry || host.endsWith(`.${entry}`));

// Returns the cleaned address, or throws. It runs when a link is made and again on every
// redirect, so a host that you block later stops working at once.
function targetUrl(value, { ownHost = '', env = process.env } = {}) {
  if (typeof value !== 'string' || !value.trim()) throw badRequest('"url" is required');
  const input = value.trim();
  if (input.length > MAX_URL) throw badRequest(`"url" can have at most ${MAX_URL} characters`);
  // The URL parser drops tabs and newlines and turns \ into /. Refuse them instead of guessing.
  if (/[\u0000-\u0020\u007f\\]/.test(input)) throw badRequest('"url" has characters that are not allowed');

  let url;
  try {
    url = new URL(input);
  } catch {
    throw badRequest('"url" must be a full address, such as https://example.com/page');
  }
  // An allow list. A block list would miss javascript:, data:, file: or the next one.
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw badRequest('Only http and https addresses are allowed');
  // https://bank.example@evil.example/ goes to evil.example.
  if (url.username || url.password) throw badRequest('"url" must not contain a user name or password');

  const host = url.hostname.replace(/\.$/, '');
  if (net.isIP(host) || host.startsWith('[')) throw badRequest('Use a domain name, not an IP address');
  if (!host.includes('.') || matches(host, ['localhost', 'local', 'internal'])) {
    throw badRequest('This address is not on the public internet');
  }
  const own = ownHost.toLowerCase().replace(/:\d+$/, '');
  if (host === own || matches(host, hostList(env.BLOCKED_HOSTS))) throw badRequest('Links to this site are not allowed');
  const allowed = hostList(env.ALLOWED_HOSTS);
  if (allowed.length && !matches(host, allowed)) throw badRequest('Links to this site are not allowed');
  // The parser percent-encodes what is left, so this is safe in a Location header.
  if (url.href.length > MAX_URL) throw badRequest(`"url" can have at most ${MAX_URL} characters`);
  return url.href;
}

// 0 means never. A date needs a time zone, or it would mean something else on each server.
function expiry(value, now = Date.now()) {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(value)) {
    throw badRequest('"expires_at" must look like 2027-01-31T18:00:00Z');
  }
  const time = Date.parse(value);
  if (Number.isNaN(time)) throw badRequest('"expires_at" is not a real date');
  if (time <= now) throw badRequest('"expires_at" must be in the future');
  return time;
}

module.exports = { randomAlias, normaliseAlias, customAlias, targetUrl, expiry };
