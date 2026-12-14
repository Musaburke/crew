---
name: golive
description: Put a new crew version live for every team (crew's own repo only, a lead only) - suggests the version, opens the version PR when needed, then publishes the release once main's checks pass. Use when the user says go live, release crew, or publish a new version.
---

# Go live

Only for crew's own repo (Musaburke/crew) and only for a lead. Anywhere else, say Go live is for crew itself and stop.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" golive`. It changes nothing: it reports the last release, the suggested version, what changed and main's checks, or says why it can't go live.
2. Tell the user in a few lines: the version it suggests (a fix only bumps the last number, anything new the middle one), the main changes, and that **this reaches every team's crew within the hour and can't be taken back**. Ask for **one** confirmation, and let them pick another version. That one yes covers every step below: never ask again between them.
3. After the yes, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" golive --version <version> --yes` in the background (it can take several minutes). It opens the version PR, waits for its checks, merges it, waits for main's checks, and publishes the release. It stops with the reason the moment a step fails, and publishes nothing then.
   - If main is already on that version and its checks pass, it only publishes.
   - If the merge needs an approval nobody can give (review is "teammate" or "lead" in crew.json), it stops and says so: tell the user, never bypass it.
   - `--no-wait` keeps the old behaviour: open the version PR and stop.
4. Say it is live: everyone's crew updates within the hour, and the hosted dashboard deploys from the release. If it stopped, say why in one line and what to do next. Never work around a refusal.
