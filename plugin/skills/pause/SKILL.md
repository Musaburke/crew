---
name: pause
description: Pause the current task so it can be resumed later, by the user or a teammate - commits, pushes and leaves a Done / Next / Watch out note on the issue. Use when the user says pause, stop for now, park this, I'll continue later, or end of day.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs":*)
---

# Pause a task

1. If there are uncommitted changes, commit them: `git add -A && git commit -m "WIP: <what state it is in>"`.
2. Write a handover note to a temp file, three short headings:
   **Done:** what works now. **Next:** the very next step. **Watch out:** anything surprising, half-finished or risky.
3. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" pause --note-file <that file>`.
4. Tell the user it is paused and how to resume: /crew:start <N>.
