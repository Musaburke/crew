---
name: report
description: Report a bug in crew itself to crew's makers, as the user or anonymously. Personal details (paths, repo names, logins, emails) are taken out, and the user sees exactly what goes before anything is sent. Use when the user says report a crew bug, crew is broken, tell the crew people, or something in crew failed and they want it fixed.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs":*)
---

# Report a bug in crew

This is for bugs in crew, not in the user's own project.

1. Write what happened in one or two plain sentences: what they did, what they expected, what happened instead. If a crew command failed in this chat, take its error text too (only the error, never code or file contents).
2. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" report "<what happened>" --error "<error text>"` (leave out `--error` if there is none). It prints exactly what would be sent and sends nothing.
3. Show the user that text in full. Ask in one line: send it under their GitHub name, send it anonymously, or not at all. Recommend under their name, so the makers can ask a follow-up.
4. On their answer, run the same command with `--send`, or with `--send --anonymous`. Never send without their yes.
   - Exit 8: it still looked like it held a secret, so nothing was sent. Take the secret out of the text and show the user again.
   - "Too many reports": wait a minute, or send under their name.
5. Give the user the issue link in one line.

Whenever you name an issue or pull request to the user, give its number and title ("#105 Report a bug from anywhere"), never the number alone.
