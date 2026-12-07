# Notes and gotchas

Things the rest of the team's Claudes should know: API quirks, rate limits, env vars, setup steps, odd bugs. Newest first, with the date.

- **2026-12-07 · Hosted dashboard (Cloudflare Worker):** never share an unfinished promise or fetch between requests, and never start GitHub work after the response without `ctx.waitUntil`. Cloudflare cancels a request's I/O when that request ends, so whoever picks up the shared read gets a cancelled one ("Something went wrong reading GitHub"). `worker/src/cache.ts` keeps finished snapshots only.
