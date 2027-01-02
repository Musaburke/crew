---
name: start
description: Start a piece of work without clashing with teammates - pick or claim a GitHub issue, check for overlap, branch and open a draft PR. Also resumes the user's own paused work. Use when the user says start, pick up issue N, what should I work on, or begins coding with no issue claimed.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs":*)
---

# Start a task

The clash check is the point. Never skip it.

1. **Status.** Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" status`. Note anything under Needs you.
2. **Pick the issue.**
   - The user named an issue: use it.
   - The user described the work ("fix the header", "build login"): pick the open issue that matches. None does? Write one yourself with `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" gh issue create` (fill What, Done when, and the files it will likely touch in backticks; if `crew.json` has areas, add `--label area:<name>` for the one it belongs to, or the PR check fails). Don't ask which issue, and don't ask before writing one.
   - The user has paused work (their own entry says paused) and asked for nothing specific: offer to resume it first.
   - The user asked what to work on: offer up to 3 from **Up next**, the user's own area first, and let them pick.
3. **Read the notes:** AGENTS.md, docs/contract.md, docs/decisions.md, docs/notes.md (skim; they are short).
4. **Clash check.** Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" clash <N>`. Also judge from the issue text and the code what it will touch.
   If anything overlaps someone else's open work, stop and tell the user in one short block: what overlaps, whose it is, and three choices:
   a. pick a different issue,
   b. wait for their PR to merge,
   c. agree who does what: draft a short, friendly comment for their issue or PR, show it, and post it only when the user says so (`node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" gh issue comment <their issue> --body-file <file>`).
   Go on only with the user's OK, then add `--ok-clash` below.
5. **Shared files.** If the work needs a change to a file under "shared" in crew.json, say so. Suggest doing that change first as its own small issue labelled area:shared.
6. **Claim it.** Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" start <N>`. It makes the branch, pushes, opens a draft PR and labels the issue doing. For an issue already assigned to the user, it resumes instead.
   - Exit code 3 means a clash it found itself: go back to step 4.
   - Exit 3 with "Another of your chats is working in this folder": run `start <N> --worktree`. It gives the task a folder of its own beside this one and prints the path. Do all the work in that folder. Use `--same-folder` only when the user says the other chat is finished.
   - Exit 3 with "Another of your chats has" (solo): that task is taken. Offer another one. Add `--take-over` only when the user says the other chat is finished.
   - Exit 3 with "waits for": another open task has to be done first. Say which one and offer a free task. Add `--ok-blocked` only when the user wants to start anyway.
   - "assigned to someone": never take it over unless the user says the owner agreed or it is stale and the user confirmed after commenting to them; then add `--take-over`. A lead (in crew.json leads, or a repo admin or maintainer) takes it over directly; anyone else gets exit 7, which means crew asked the owner on the issue instead. Tell the user that.
   - Exit 3 after the PR opened means a teammate started the same issue a moment earlier, and crew undid this claim. Say who has it and offer another issue.
7. **Tell the user** in one line: you set it up as a task (issue and draft PR link), plus anything from the notes that matters here. Then do the work. Changes they had already made on the main branch come along to the task branch.
8. **While working:** commit and push after each working step (`git push`), so the team sees progress. Stay inside the user's area; the guard asks before edits elsewhere.

**Solo repo** (`"mode": "solo"` in crew.json): there are no teammates, so skip step 4's messages to others and the area check. An idea for later is not a task: `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" idea "<text>"`.

Whenever you name an issue or pull request to the user, give its number and title ("#36 New collaborators join the team"), never the number alone.
