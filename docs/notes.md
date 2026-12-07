# Notes and gotchas

Things the rest of the team's Claudes should know: API quirks, rate limits, env vars, setup steps, odd bugs. Newest first, with the date.

- **2026-12-07 · First-chat hello:** whether someone has had the hello in a repo is kept in `~/.claude/crew/once/hello-<repo hash>`, not in `.git/crew`, so a lost cache or another clone or worktree never repeats it. It is saved before any GitHub call. To see the hello again while testing, delete that file and `.git/crew/seen.json` (#48).
- **2026-12-07 · Dashboard, new tasks:** a task made on the real dashboard has a negative stand-in number until GitHub answers the save. Then it takes the number GitHub gave it, from the save's answer (`number`). Show task numbers with `taskNo(t)`, which says "New" for these, and check `isNew(t)` before offering any change or `Start #N` command. Never guess the next number: issue numbers are shared with pull requests and with anyone else making one (#50).
- **2026-12-07 · Hosted dashboard (Cloudflare Worker):** never share an unfinished promise or fetch between requests, and never start GitHub work after the response without `ctx.waitUntil`. Cloudflare cancels a request's I/O when that request ends, so whoever picks up the shared read gets a cancelled one ("Something went wrong reading GitHub"). `worker/src/cache.ts` keeps finished snapshots only.

- **2026-12-07 · Live updates (hosted):** a WebSocket can't carry the `x-crew` header, so `/api/live` is checked before that rule, by exact Origin, sign-in and a REST call as the person. The live message is only ever the word "changed": never put board data in it, because the room doesn't know who may see what. Needs `WEBHOOK_SECRET` set on the worker and the same secret, the webhook URL and the events on the GitHub App; without them `/webhook` answers 503 and pages fall back to the 15 s check.

- A branch rule that needs an approving review deadlocks a team of one: GitHub won't let you approve your own PR. `crew merge` skips the review wait when nobody else is in crew.json and retries as an admin; `crew doctor` spots it and `--fix-reviews` sets required approvals to 0 (#54).
