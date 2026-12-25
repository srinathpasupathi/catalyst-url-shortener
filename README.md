# URL shortener on Catalyst by Zoho

A URL shortener on [Catalyst by Zoho](https://catalyst.zoho.com/) with custom aliases, expiry dates, click counts and a small dashboard.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

## What it does

- Signed-in users make short links, with an alias of their own or a random one of 7 characters.
- Anyone can open a short link. It answers with a 302 redirect and counts the click.
- A link can expire. Its owner can switch it off and on, or delete it.
- Each user sees only their own links.

## How it fits together

```text
visitor     GET /server/go/summer-sale ----+
                                           v
dashboard   /server/go/api/links ---> functions/go/  one Advanced I/O function
web/, React + Vite on Slate                |
                                           +--> Cache: alias to address, for up to an hour
                                           +--> Data Store: the Links table
```

| File | What's in it |
| --- | --- |
| `functions/go/app.js` | routes and replies |
| `functions/go/links.js` | what each route does |
| `functions/go/rules.js` | which addresses, aliases and dates are accepted |
| `functions/go/catalyst.js` | the only file that uses the SDK |

## How it deals with the usual problems

**Unsafe addresses.** Only `http` and `https` are accepted, so `javascript:` and `data:` are out. Also refused: user names in the address (`https://bank.example@evil.example`), IP addresses, internal names such as `localhost`, and links back to the shortener itself. The check runs again on every redirect. If you add a host to `BLOCKED_HOSTS`, its existing links stop too.

**Two people want the same alias.** `link_alias` is a unique column, so the database decides. The second person gets a 409. A deleted alias stays taken, so nobody can take over a link that's already printed somewhere.

**Clicks at the same moment.** Reading the count, adding one and writing it back would lose clicks. The SDK has no increment method, so the code runs `UPDATE Links SET click_count = click_count + 1` in ZCQL. Measured on 25 December 2026 in the Development environment: of 200 redirects, 10 at a time, 165 were served and exactly 165 were counted. The platform refused the other 35 with a 429. Keep `link_alias` unique in this table: the counter depends on it. These are observations, not documented guarantees.

**Old cache entries.** The update that counts a click also returns the row. So a link that was switched off stops, even when an old copy is still in the cache. A click in the very same moment as the switch may still go through.

## Try it on your machine

You need Node.js 22 or later. I use 24. You don't need a Catalyst account for this part.

```bash
npm run setup      # installs functions/go and web
npm test
npm run dev        # the function, on port 3000
npm run dev:web    # the dashboard, in a second terminal
```

Open the address that Vite prints and pick a user.

This runs the real function and the real SDK against `dev/fake-catalyst.js`, a small in-memory stand-in that I wrote. It isn't an official emulator, and it forgets everything when you stop it.

## Set it up on Catalyst

The quickest way is to open the repo in Claude Code, Codex or Cursor and paste the prompt from [PROMPT.md](PROMPT.md).

To do it yourself, you need a Catalyst project and the Catalyst CLI (`npm install -g zcatalyst-cli`, then `catalyst login`).

1. Link the folder to your project. Check afterwards that the content of `catalyst.json` is unchanged. The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

   ```bash
   catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
   ```

2. In the console, open **CloudScale > Data Store** and create a table called `Links`. `schema.json` has the same list.

   | Column | Type | Mandatory | Unique |
   | --- | --- | --- | --- |
   | `link_alias` | Var Char | yes | yes |
   | `target_url` | Text | yes | no |
   | `owner_id` | Var Char | yes | no |
   | `link_status` | Var Char | yes | no |
   | `expires_ms` | BigInt | yes | no |
   | `click_count` | BigInt | yes | no |
   | `create_token` | Var Char | yes | no |
   | `created_ms` | BigInt | yes | no |

3. For this table, open **Scopes & Permissions** and clear Select, Insert, Update and Delete for the **App User** role ([docs](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/)). The function uses admin scope, so it doesn't need them. In the live test, a new table had Select switched on for App User. With that on, a signed-in user may be able to read everyone's links directly.

4. Open **CloudScale > Authentication** and set up **Hosted Authentication** ([docs](https://docs.catalyst.zoho.com/en/cloud-scale/help/authentication/native-catalyst-authentication/hosted-authentication-type/configure-hosted-authentication/)). Everyone who can sign in can make links. Leave **Public Signup** off unless you want strangers to do that.

5. Optional: limit where links can go. Put host names in `functions/go/catalyst-config.json`, separated by commas. Subdomains are included.

   ```json
   "env_variables": { "ALLOWED_HOSTS": "example.com", "BLOCKED_HOSTS": "" }
   ```

   | Variable | Meaning |
   | --- | --- |
   | `ALLOWED_HOSTS` | if set, links can only go to these hosts |
   | `BLOCKED_HOSTS` | links can never go to these hosts |

   Leave out a variable that you don't use.

6. Deploy the function. It prints the function's URL.

   ```bash
   npm run setup
   npm test
   catalyst deploy --only functions:go
   ```

7. Tell the dashboard where the function is, then deploy it.

   ```bash
   cp web/.env.example web/.env.production    # then put your function URL in it
   catalyst deploy slate links-web
   ```

   This waits for the build and shows its log. Read the end of it: `--only slate:` also reports success when the build fails.

8. The dashboard and the function have different domains. In **Authentication > Whitelisting > Authorized Domains**, add the Slate domain and turn on CORS ([docs](https://docs.catalyst.zoho.com/en/cloud-scale/help/authentication/whitelisting/authorized-domains/implementation/)). The code sends no CORS headers of its own.

If you use [Security Rules](https://docs.catalyst.zoho.com/en/serverless/help/security-rules/implementation/), don't require authentication for the whole function. Visitors who open a short link aren't signed in. The function checks the user itself on everything under `/api`.

## The API

`TOKEN` is what `generateAuthToken('functions')` returns in the browser.

```bash
GO=https://YOUR_PROJECT_DOMAIN/server/go
AUTH="Authorization: Zoho-oauthtoken TOKEN"
JSON="Content-Type: application/json"

curl -H "$AUTH" -H "$JSON" $GO/api/links \
  -d '{"url":"https://example.com/long/page","alias":"summer-sale","expires_at":"2030-01-31T18:00:00Z"}'
curl -H "$AUTH" "$GO/api/links?page=1"
curl -H "$AUTH" -H "$JSON" -X PATCH -d '{"status":"disabled"}' $GO/api/links/ID
curl -H "$AUTH" -X DELETE $GO/api/links/ID

curl -i $GO/summer-sale    # no sign-in needed
```

Against `npm run dev`, use `GO=http://127.0.0.1:3000/server/go` and `AUTH="x-local-user: alice"`.

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/:alias` | redirects and counts the click |
| GET | `/api/me` | who is signed in |
| GET | `/api/links?page=` | your links, newest first, 50 per page |
| POST | `/api/links` | `url`, and optionally `alias` and `expires_at` |
| GET | `/api/links/:id` | one link |
| PATCH | `/api/links/:id` | `status` (`active` or `disabled`), `expires_at` (`null` for never) |
| DELETE | `/api/links/:id` | deletes the link and keeps the alias reserved |

An unknown alias gives 404. A link that's off, expired or deleted gives 410. A link's address can't be changed, because people may already trust it.

## Things that can catch you out

- **The links aren't very short.** They look like `https://YOUR_PROJECT_DOMAIN/server/go/summer-sale`. You can map your own domain ([docs](https://docs.catalyst.zoho.com/en/cloud-scale/help/domain-mappings/introduction/)), but I expect `/server/go/` to stay in the path. I haven't tried it. If short links use another domain than the API, set `VITE_SHORT_URL` next to `VITE_API_URL`, for example `https://go.example.com/server/go`.
- **On Node 20, npm quietly installs an old SDK.** `npm install @zcatalyst/auth` gives you 0.0.4 instead of 1.0.1, because the 1.x packages ask for Node 22 or later. This repo pins the exact versions and runs on the `node24` stack.
- **Always pass the app to the service class** (`new Datastore(app)`), so calls run with the scope you chose. A test checks for this.
- **Pass a scope to `zcAuth.init` every time.** Visitors have no user credentials, so the redirect needs `{ scope: 'admin' }`. It only reads one link and adds one to its count.
- **A click can be counted twice.** The SDK sends a request again when the connection drops, writes included. That's fine for click counts. Don't copy this counter for money or stock.
- **A click can be missed.** If the counter fails or takes more than 1.5 seconds, the visitor is sent on anyway.
- **Clicks aren't people.** Bots, link previews and reloads count too.
- **The SDK can report your own new alias as taken**, for the same reason. Each row has a random `create_token`, so the code can tell its own row from someone else's.
- **The cache saves a read, not the write.** Each click still updates the Data Store. The cache also lets a redirect go through while the counter is slow or failing. In that case, a link that was just switched off can still work from an old cached copy, for up to an hour.
- **A burst of visitors can get a 429 from Catalyst.** Measured on 25 December 2026 in the Development environment, in a project shared with other tests: 10 redirects at once were mostly fine, but with 20 or more at once, some got `Concurrency limit reached for the feature FUNCTIONS`. The function never sees those requests, so it can't redirect or count them. Test with your own traffic before you print a link on a poster.
- **HEAD requests got a 405 in the live test**, with an empty reply that didn't come from this code. The function does handle HEAD, and does so locally. Some link checkers send HEAD and may report the link as broken.
- **`LIMIT` in ZCQL counts from 1.** `LIMIT 0,50` and `LIMIT 1,50` returned the same rows. Paging from 0 shows one row twice.
- **A conditional `UPDATE` is not a lock.** To let one request win, use an insert into a unique column, as this code does for the alias.
- **Cached values have limits.** By default, a key can have 50 characters and a value 16,000 ([docs](https://docs.catalyst.zoho.com/en/api/code-reference/cloud-scale/cache/insert-key-value-in-segment/)), and an entry lives for at most two days ([docs](https://docs.catalyst.zoho.com/en/cloud-scale/help/cache/key-concepts/)).

## What's missing

- A check against lists of known phishing sites. The rules here look at the form of an address, not at what's on the page.
- Rate limits. Someone could guess aliases or make thousands of links. Look at throttling in [API Gateway](https://docs.catalyst.zoho.com/en/cloud-scale/help/api-gateway/key-concepts/).
- Click history by day, country or referrer. Only the total is stored.

## When not to use this

- You need a very short address like `go.example/x`.
- You need detailed analytics or exact counts.
- You want to open it to the public. Add the missing checks first, because public shorteners attract spam.

## Status

**Deployed and tested on 25 December 2026 in the Development environment** (India data centre, Node 24 stack). [RESULTS.md](RESULTS.md) has the commands and the numbers.

- **Run live:** redirects, click counts under load, unsafe addresses, switched-off and expired links with a warm cache, the cache limits, and that every `/api` route refuses a visitor, a made-up token and forged identity headers. The dashboard also loaded from Slate and showed its sign-in page.
- **Run live, but without a sign-in:** creating, listing, changing and deleting links. A temporary test function called the same code with a made-up owner ID.
- **Tested locally only:** the API with a signed-in user, one user trying to reach another user's links over HTTP, and the dashboard after sign-in. 36 automated tests run the function and the real `@zcatalyst` packages on Node 24 against the stand-in in `dev/`.
- **Not tested:** the hosted sign-in page, the browser token across the two domains, a mapped domain, Security Rules, and the Production environment. Check the sign-in first when you deploy.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-api-keys](https://github.com/srinathpasupathi/catalyst-api-keys): add API keys and rate limits to an API
- [catalyst-feature-flags](https://github.com/srinathpasupathi/catalyst-feature-flags): switch features on for some users without a deployment
- [catalyst-audit-log](https://github.com/srinathpasupathi/catalyst-audit-log): record who did what, and notice later changes
- [catalyst-calendar-feed](https://github.com/srinathpasupathi/catalyst-calendar-feed): publish events that people subscribe to in their calendar

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
