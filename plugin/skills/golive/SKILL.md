---
name: golive
description: Put a new crew version live for every team (crew's own repo only, a lead only) - suggests the version, opens the version PR when needed, then publishes the release once main's checks pass. Use when the user says go live, release crew, or publish a new version.
---

# Go live

Only for crew's own repo (Musaburke/crew) and only for a lead. Anywhere else, say Go live is for crew itself and stop.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" golive`. It changes nothing: it reports the last release, the suggested version, what changed and main's checks, or says why it can't go live.
2. Tell the user in a few lines: the version it suggests (1.6.1 for fixes only, 1.7.0 for anything new), the main changes, and that **this reaches every team's crew within the hour and can't be taken back**. Ask them to confirm, and let them pick another version.
3. Only after a clear yes, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" golive --version <version> --yes`.
   - If main isn't on that version yet, this opens the version PR (step 1 of 2). Merge it with the merge skill once its checks pass (a lead may merge without review on a team of one), wait for main's checks (Mac included), then run step 3 again to publish.
   - If main is on that version and its checks pass, it publishes the release. Say it is live: everyone's crew updates within the hour, and the hosted dashboard deploys from the release.
4. If it refuses (checks running or failing, version not newer), say why in one line and what to do next. Never work around a refusal.
