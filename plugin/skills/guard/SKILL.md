---
name: guard
description: Show or change how crew's guard treats edits outside the user's area or to shared files - ask (default), warn or off. Main-branch and force-push protection never turns off. Use when the user says guard, stop asking, turn off the area check, or warn me instead.
argument-hint: "[ask|warn|off]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs":*)
---

# Guard mode

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" guard $ARGUMENTS` and show the result in one line. The mode applies to this user in this clone only.

Whenever you name an issue or pull request to the user, give its number and title ("#36 New collaborators join the team"), never the number alone.
