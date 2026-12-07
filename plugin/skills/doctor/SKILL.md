---
name: doctor
description: Check that crew is set up right - Node, git, GitHub sign-in, crew.json, labels, the PR check, the status line - and fix what it can. Use when something in crew isn't working, or the user says doctor, check crew, or is crew set up.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs":*)
---

# Doctor

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" doctor`.
2. For each FIX line, do the fix yourself when you can (labels; the PR check with `crew pin`, committed through a PR; adding the user to crew.json via a PR). For logins or installs, give the user the exact command to run.
3. If it says main needs a review nobody on the team can give, explain it in plain words and, on the user's OK, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" doctor --fix-reviews` (it needs a repo admin; for a ruleset, give them the GitHub steps it prints).

Whenever you name an issue or pull request to the user, give its number and title ("#36 New collaborators join the team"), never the number alone.
