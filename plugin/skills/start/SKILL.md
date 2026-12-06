---
name: start
description: Start a piece of work without clashing with teammates - pick or claim a GitHub issue, check for overlap, branch and open a draft PR. Also resumes the user's own paused work. Use when the user says start, pick up issue N, what should I work on, or begins coding with no issue claimed.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs":*)
---

# Start a task

The clash check is the point. Never skip it.

1. **Status.** Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" status`. Note anything under Needs you.
2. **Pick the issue.**
   - The user named one: use it.
   - The user has paused work (their own entry says paused): offer to resume it first.
   - Otherwise offer up to 3 from **Up next**, the user's own area first, and let them pick. No issue fits? Offer to write one with `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" gh issue create` (fill What, Done when, and the files it will likely touch in backticks).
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
   - "assigned to someone": never take it over unless the user says the owner agreed or it is stale and the user confirmed after commenting to them; then add `--take-over`. A lead (repo admin or maintainer) takes it over directly; anyone else gets exit 7, which means crew asked the owner on the issue instead. Tell the user that.
   - Exit 3 after the PR opened means a teammate started the same issue a moment earlier, and crew undid this claim. Say who has it and offer another issue.
7. **Tell the user** in two lines: the issue, the branch and draft PR link, plus anything from the notes that matters here. Then do the work.
8. **While working:** commit and push after each working step (`git push`), so the team sees progress. Stay inside the user's area; the guard asks before edits elsewhere.
