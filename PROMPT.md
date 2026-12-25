# The prompt

Open this folder in Claude Code, Codex or Cursor and paste this:

```text
Set up this URL shortener in my own Catalyst project. Read README.md and AGENTS.md first.

1. Check that I have Node 22 or later, and that the Catalyst CLI is installed and logged in.
   If not, tell me what to run and wait.
2. Run `npm run setup` and `npm test`. Stop if a test fails.
3. Show me my Catalyst projects and ask which one to use. Don't pick one for me.
4. Run `catalyst init` for that project. Keep the existing catalyst.json, functions and web folders.
5. The Links table in schema.json has to exist. Create it if you have a tool for it, otherwise give me the
   exact console steps. Match the names, types, mandatory and unique settings. link_alias must be unique.
6. New tables may give the App User role Select. Make sure it has no Select, Insert, Update or Delete permission on the table.
7. Tell me how to set up Hosted Authentication. Ask who should be able to make links, and explain that
   Public Signup lets anyone do it.
8. Ask if links should only go to certain sites. If yes, set ALLOWED_HOSTS in
   functions/go/catalyst-config.json.
9. Show me what will be deployed and ask before you deploy. Then run `catalyst deploy --only functions:go`.
10. Copy web/.env.example to web/.env.production and put the function URL in it.
    Ask again, then run `catalyst deploy --only slate:links-web`.
11. Tell me how to add the Slate domain under Authorized Domains with CORS on.
12. Test it with me: make a link, open it in a private window, check that the count goes up, switch it off,
    and check that it stops. I'll do the sign-in.
```
