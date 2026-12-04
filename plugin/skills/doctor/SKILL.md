---
name: doctor
description: Check that crew is set up right - Node, git, GitHub CLI and sign-in, crew.json, labels, the PR check, the status line - and fix what it can. Use when something in crew isn't working, or the user says doctor, check crew, or is crew set up.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs":*)
---

# Doctor

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" doctor`.
2. For each FIX line, do the fix yourself when you can (labels, workflow, adding the user to crew.json via /crew:setup). For logins or installs, give the user the exact command to run.
