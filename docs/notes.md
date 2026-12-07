# Notes and gotchas

Things the rest of the team's Claudes should know: API quirks, rate limits, env vars, setup steps, odd bugs. Newest first, with the date.

- **2026-12-07 · Live updates (hosted):** a WebSocket can't carry the `x-crew` header, so `/api/live` is checked before that rule, by exact Origin, sign-in and a REST call as the person. The live message is only ever the word "changed": never put board data in it, because the room doesn't know who may see what. Needs `WEBHOOK_SECRET` set on the worker and the same secret, the webhook URL and the events on the GitHub App; without them `/webhook` answers 503 and pages fall back to the 15 s check.
