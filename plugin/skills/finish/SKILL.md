---
name: finish
description: Finish a task - check scope, write decisions and gotchas to docs/, catch up with main, run the checks, mark the pull request ready and ask teammates to review. Use when the user says finish, done, ready for review, open the PR, or the issue's "Done when" is met.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs":*)
---

# Finish a task

1. **Scope.** `git diff --stat origin/<main>...HEAD` (main branch is in crew.json). If files outside the issue's area or shared files changed without an area:shared label, tell the user before going on.
2. **Write it down.** Decisions made (a library, an API, a data shape, a trade-off): add an entry at the top of docs/decisions.md with date, who, what, why. Gotchas another Claude would trip over: top of docs/notes.md with the date. A changed shape: docs/contract.md. Commit these.
3. **PR text.** Update the PR description (`node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" gh pr edit --body-file <file>`): keep "Closes #N", say what changed and how it was checked, using .github/pull_request_template.md.
4. **Finish.** Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" finish`. It merges the latest main, runs the commands in crew.json, pushes, marks the PR ready and requests review.
   - Exit 4, merge conflicts: resolve the ones in the user's own files. Conflicts in someone else's area or a shared file: stop and show the user; never guess. Lockfile: take main's version and reinstall. Commit, then run finish again.
   - Exit 5, a check failed: fix it, commit, run finish again.
   - Exit 6, crew.json's commands are new or changed on this computer: show the user the exact commands it printed and ask if they look right (a teammate could have changed them). Only on their yes, run finish again with `--trust-commands`.
   - Exit 8, a possible secret or env file in the branch: show the user, help take it out of the branch, and tell them to rotate a real key. Never bypass it.
5. **Tell the user:** the PR link, who it waits on, and offer to pick up the next task.
6. **Review is off** (crew.json `review: "off"`, finish says "Review is off for this repo"): don't wait for anyone. Once the checks pass, run the merge skill, then offer **Go live** once, in one line, if this is crew's own repo and the user is a lead. Otherwise stop at the merge.

Whenever you name an issue or pull request to the user, give its number and title ("#36 New collaborators join the team"), never the number alone.
