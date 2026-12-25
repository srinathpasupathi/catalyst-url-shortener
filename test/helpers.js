'use strict';

const http = require('node:http');
const { createFakeCatalyst, catalystHeaders } = require('../dev/fake-catalyst');

const person = (id, name, status = 'ACTIVE') => ({
  user_id: String(id), email_id: `${name}@example.com`, first_name: name, last_name: 'Test', status
});

// Runs the real function and the real SDK against the fake Catalyst API.
async function startApp() {
  const fake = createFakeCatalyst({
    schema: require('../schema.json'),
    users: { alice: person(501, 'alice'), bob: person(502, 'bob'), gone: person(503, 'gone', 'DISABLED') }
  });
  await fake.start();
  const handler = require('../functions/go');
  const server = http.createServer((req, res) => {
    Object.assign(req.headers, catalystHeaders(req.headers['x-test-user']));
    handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/server/go`;

  async function call(user, method, path, body, headers = {}) {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers: {
        ...(user && { 'x-test-user': user }),
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...headers
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, body: text ? JSON.parse(text) : undefined };
  }
  // A visitor: not signed in, and doesn't follow the redirect.
  async function visit(alias, method = 'GET') {
    const res = await fetch(`${base}/${alias}`, { method, redirect: 'manual' });
    return { status: res.status, headers: res.headers, location: res.headers.get('location'), text: await res.text() };
  }
  return { fake, call, visit, stop: async () => { server.close(); server.closeAllConnections(); await fake.stop(); } };
}

module.exports = { startApp };
