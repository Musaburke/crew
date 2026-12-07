---
name: status
description: Show who on the team is working on what, any clashes, reviews waiting and what is up next. Use when the user asks what the team is doing, who is on what, what is going on, or before choosing work.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs":*)
---

# Team status

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" status`.
2. Show the output as it is. If it has a **Needs you** section, lead with that in one line, then offer to do the matching thing yourself (review the PR, merge, or draft a word to the person about a clash). Never ask the user to type a command.

Whenever you name an issue or pull request to the user, give its number and title ("#36 New collaborators join the team"), never the number alone.
