---
name: catchup
description: What changed in the repo since the user was last here - merged PRs, new issues, mentions and changes to the shared notes. Use when the user says catch me up, what did I miss, what changed, or comes back after time away.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs":*)
---

# Catch up

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" catchup` (add `--since <ISO date>` if the user names a time).
2. Show it. If shared notes changed, read those files in docs/ and give the one or two points that matter for the user's current work.

Whenever you name an issue or pull request to the user, give its number and title ("#36 New collaborators join the team"), never the number alone.
