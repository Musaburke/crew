---
name: pause
description: Pause the current task so it can be resumed later, by the user or a teammate - commits, pushes and leaves a Done / Next / Watch out note on the issue. Use when the user says pause, stop for now, park this, I'll continue later, or end of day.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs":*)
---

# Pause a task

1. If there are uncommitted changes, commit them without sweeping in stray files:
   - `git add -u` (changes to files git already tracks).
   - New files (`git status --porcelain` lines starting `??`): list them for the user and add only the ones they say belong in the work. Never add `.env`, keys or credentials; suggest adding those to `.gitignore` instead.
   - `git commit -m "WIP: <what state it is in>"`.
2. Write a handover note to a temp file, three short headings:
   **Done:** what works now. **Next:** the very next step. **Watch out:** anything surprising, half-finished or risky.
3. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" pause --note-file <that file>`.
   - Exit 8: crew found a possible secret in the commits or the note, and pushed nothing. Show the user what it found and help remove it; never work around the check.
4. Tell the user it is paused and that they can just ask to carry on with #N any time. Never put file contents, diffs or keys in the note: on a public repo it is public.

Whenever you name an issue or pull request to the user, give its number and title ("#36 New collaborators join the team"), never the number alone.
