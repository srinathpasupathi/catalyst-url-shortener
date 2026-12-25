# Test results

What happened when this version ran on a live Catalyst project. The data was made up.

## Setup

| | |
| --- | --- |
| Date | 25 December 2026 |
| Environment | Development, India data centre |
| Function | Advanced I/O, `node24` stack, 256 MB |
| CLI | `zcatalyst-cli` 1.27.2 for the function and for Slate |
| Packages | `@zcatalyst/auth` 1.0.1, `cache` 1.0.0, `datastore` 1.0.0 |

Other tests used the same project at the same time, so treat the limits below as observations.

Creating links needs a signed-in user, and nobody signed in for these tests. A temporary second function, protected by a key and deleted afterwards, called the same `create`, `update`, `list` and `remove` code with a made-up owner ID. Redirects and refusals went through the real function.

## Local tests

```bash
npm run setup
npm test
```

36 passed, 0 failed, on Node 24. With a rule broken on purpose (address checks, paging, the status condition), tests failed each time.

## Deploy

```bash
catalyst deploy --only functions:go --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy --only slate:links-web --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
```

Both worked. For a few seconds after a first deploy, some requests got a 404 `The function you are trying to access is not available`. The dashboard loaded from Slate and showed its sign-in page.

## Who gets in

```bash
curl -i https://YOUR_PROJECT_DOMAIN/server/go/api/links
# 401 {"error":"unauthorized","message":"Sign in first"}
```

| Caller, on all 6 API routes | Answer |
| --- | --- |
| Nobody signed in | 401 from this code |
| Forged `x-zc-*` identity headers | 401 from this code |
| Made-up token | 401 from Catalyst, `INVALID_TOKEN` |
| Table or ZCQL API called directly, no sign-in | 401 from Catalyst |

## The same alias at the same moment

12 requests for one alias, 3 rounds: one 201 and eleven 409 each time, one row in the table, and the link went to the winner's address.

## Clicks

| Test | Answers | Counted |
| --- | --- | --- |
| 100 redirects, 10 at a time | 100 x 302 | 100 |
| 200 redirects, 10 at a time | 165 x 302, 35 x 429 | 165 |
| 100 redirects, 50 at a time | 25 x 302, 75 x 429 | 25 |

Every redirect that was served was counted. The 429 came from Catalyst (`Concurrency limit reached for the feature FUNCTIONS`) and never reached the function.

The counter depends on the unique column in this table, so keep it.

## Unsafe addresses

`javascript:`, `data:`, `ftp:`, `//evil.example`, `127.0.0.1` (also as `2130706433`), `[::1]`, `localhost`, a user name in the address, a line break, and links back to the shortener itself: all refused with a 400.

Rows with `javascript:alert(1)`, `http://169.254.169.254/` and the shortener's own address were then written straight into the table. Opening them gave 410 and no `Location` header.

A 2,048-character address worked, on the first visit and from the cache.

## Switched off and expired, with a warm cache

| Step | Answer |
| --- | --- |
| Open the link, so it is cached | 302 |
| Switch it off, open it | 410 |
| Put the old "active" copy back in the cache, open it | 410, and the copy was removed |
| Switch it on, open it | 302 |
| Set an expiry 6 seconds ahead, open it, wait, open it again | 302, then 410 |
| Put back an old copy without the expiry, open it | 410 |
| Delete it, open it, ask for the alias as another owner | 204, 410, 409 |

## The cache

| Test | Result |
| --- | --- |
| Read a key that isn't there | no error. `get()` has `cache_value: null`, `getValue()` returns `null` |
| Delete a key that isn't there | no error |
| `update()` on a new key | adds it |
| Value of 16,000 characters | stored and read back, also with 2-byte characters |
| Value of 16,001 characters | 403 `LIMIT_REACHED` |
| Key of 50 and 51 characters | stored, 403 `LIMIT_REACHED` |

## Found and fixed

- **Page 2 repeated the last link of page 1.** `LIMIT` counts from 1, and the code started at 0. With 52 links, the pages now hold 50 and 2.
- **A blocked address was still counted as a click.** The address is now checked first.
- **Two slashes and a bracket in the path** (`//[`) threw an error outside the error handler when run locally. Catalyst itself answered 400 before the function saw it.

## Didn't work as expected

HEAD requests got an empty 405 that didn't come from this code.

## Not tested

Sign-in, the browser token across the two domains, a mapped domain, Security Rules, and Production.
