---
name: note
description: Leave a note for a teammate (or everyone) on the crew board, so it shows in their dashboard and status line. A note to one or more people pings each of them on GitHub. Use when the user says tell Sayed..., let the team know..., leave a note, message X, or reply to a note.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs":*)
---

# Leave a note

1. Work out who it is for: one or more teammates' GitHub logins (from crew.json `people`, up to 8, joined by commas), or `all`. If unclear, ask in one line.
2. Write the note in the user's words. The first line is its title (short); more lines are fine. Never put keys, passwords, file contents or diffs in it: everyone with repo access can read it.
3. If it is about a task, add `--about <issue number>`. To answer a note, use `--reply <note id>` instead of `--to`.
4. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" note "<text>" --to <login[,login...]|all> [--about N]`.
   - Exit 8: it looked like a secret; nothing was posted. Tell the user.
   - "Saved in the outbox": GitHub was unreachable; it posts itself at the next chat start.
5. Tell the user in one line that it is posted, and who gets a ping.

Whenever you name an issue or pull request to the user, give its number and title ("#36 New collaborators join the team"), never the number alone.
