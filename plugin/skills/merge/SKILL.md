---
name: merge
description: Merge the user's own approved pull request with green checks - squash, delete the branch, update main and close the issue. --urgent merges without approval and flags it to the team. Use when the user says merge, ship it, or it's approved.
---

# Merge

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" merge` (optionally a PR number).
2. crew.json's `review` setting decides who must approve: `off` (nobody: it merges at once and nothing is flagged), `teammate` (anyone else on the team) or `lead` (a lead). If it refuses because the PR is not approved, say who it waits on. Only if the user says it truly cannot wait, explain that it will be flagged "merged without review" for everyone until someone reviews it, and on their OK run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" merge --urgent`. Checks must still pass. On a team of one there is nobody to wait on, so it merges without asking for a review.
3. If it exits with code 10, a teammate's PR builds on this branch: tell the user whose, in one line, and ask whether to merge and keep the branch. On yes run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" merge --keep-branch`.
4. If GitHub refuses because main needs a review nobody can give, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" doctor` and offer the fix it prints.
5. Tell the user it merged, that they are on main and up to date, and what happened to the branch (deleted, with Restore branch on the PR page, or kept), and offer to pick up the next task.

Whenever you name an issue or pull request to the user, give its number and title ("#36 New collaborators join the team"), never the number alone.
