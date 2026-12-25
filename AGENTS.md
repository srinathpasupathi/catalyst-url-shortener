# Notes for coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

URL shortener on Catalyst by Zoho. One Advanced I/O function in `functions/go`, one React dashboard for Slate in `web`.

## Commands

- `npm run setup` installs both parts. Use Node 24 (22 is the minimum).
- `npm test` runs everything. No Catalyst account is needed.
- `npm run dev` and `npm run dev:web` run the app locally with made-up users.
- `catalyst deploy --only functions:go` and `catalyst deploy slate links-web` deploy. Ask the user first.

## Layout

- `functions/go/app.js`: routes. `links.js`: behaviour. `rules.js`: what counts as a valid address, alias or date.
- `functions/go/catalyst.js`: the only file that uses the SDK.
- `schema.json`: the table. The fake API and a README test read it.
- `dev/fake-catalyst.js`: a local stand-in for the Catalyst API. It accepts only the ZCQL this repo uses. If you write a new kind of query, check it against the ZCQL docs, then teach it to the fake.

## Don't change these

- Always pass the app to the service class (`new Datastore(app)`, `new Cache(app)`, `new UserManagement(app)`), so calls run with the scope you chose. A test checks this.
- `rules.targetUrl` is an allow list of schemes. It runs on create and on every redirect.
- `link_alias` stays unique. Don't replace the insert with "check, then insert". Keep a unique column in this table: the counter depends on it.
- Count with `click_count = click_count + 1` in one query. Never read, add and write.
- The redirect is a 302 with `no-store`. A 301 would be remembered by browsers, and then expiry and the off switch stop working.
- Queries for the dashboard always have the `owner_id` condition. Another user's link gives the same 404 as a missing one.
- Addresses never go into ZCQL. Only values that pass `quote()` do.
- Deleting sets a status. It doesn't remove the row, so the alias stays taken.
- A cache failure is logged and ignored.
- Don't add `Access-Control-*` headers. CORS is set in the Catalyst console.
- Local sign-in stays behind `import.meta.env.DEV`, and `dev/` stays out of `functions/`.

## Catalyst facts this code relies on

- `@zcatalyst/*` 1.x needs Node 22 or later. On Node 20, `npm install @zcatalyst/auth` silently picks 0.0.4. Keep the exact pins, and check that the lockfile says 1.x.
- Call `zcAuth.init(req, { scope })` with a scope every time. Visitors have no user credentials, so the redirect needs `admin`.
- Failed calls reject with a plain object `{ statusCode, code, message }`, not an `Error`.
- A duplicate in a unique column fails with `DUPLICATE_VALUE` and status 409.
- The SDK resends a request when the connection drops, writes included. A `DUPLICATE_VALUE` can be about your own row (compare `create_token`), and a click can count twice.
- ZCQL `UPDATE` returns the rows it changed. An empty array means that the condition didn't match. A conditional UPDATE is not a lock; use an insert into a unique column when only one caller may win.
- `LIMIT` counts from 1. The first page is `LIMIT 1,50`.
- A cache miss gives `cache_value: null`, not an error. `getValue()` returns `null`.
- Many requests at once get a platform 429 that never reaches the function.
- A SELECT returns at most 300 rows by default and gives no warning.
- Numbers and IDs come back as strings.
- `segment.update()` adds a missing key too. The expiry is in whole hours.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
