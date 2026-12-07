---
name: merge
description: Merge the user's own approved pull request with green checks - squash, delete the branch, update main and close the issue. --urgent merges without approval and flags it to the team. Use when the user says merge, ship it, or it's approved.
---

# Merge

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" merge` (optionally a PR number).
2. If it refuses because the PR is not approved, say who it waits on. Only if the user says it truly cannot wait, explain that it will be flagged "merged without review" for everyone until someone reviews it, and on their OK run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" merge --urgent`. Checks must still pass. On a team of one there is nobody to wait on, so it merges without asking for a review.
3. If GitHub refuses because main needs a review nobody can give, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" doctor` and offer the fix it prints.
4. Tell the user it merged, that they are on main and up to date, and offer to pick up the next task.

Whenever you name an issue or pull request to the user, give its number and title ("#36 New collaborators join the team"), never the number alone.
