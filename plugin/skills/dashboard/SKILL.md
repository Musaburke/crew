---
name: dashboard
description: Open the team dashboard in the browser - tasks, plan, pull requests, members and notes for this repo, live from GitHub. Use when the user says open the dashboard, show the board, show me the team, the plan, or wants to see or change tasks, dates or phases visually.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" dashboard:*)
---

# Open the dashboard

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" dashboard`.
2. Say what it printed in one line. Nothing more: the dashboard explains itself.
3. If it lists something missing (signing in to GitHub): do every `run:` line yourself, then give each `the user types:` line exactly, as one paste-ready line, and say why in a few words (it needs their password or a browser sign-in). Then run step 1 again.
4. If it says the crew App isn't installed: give the user the install link it printed in one line, and who has to click Install (them if they're an admin, else the repo owner). Once they say it's on, run step 1 again.
5. If it opened the local one and the user wants the dashboard on their phone or without Claude: a repo admin installs the crew App once at https://github.com/apps/crew-dashboard/installations/new (pick only this repo). After that, "open the dashboard" opens the hosted page, which can be added to the Home Screen.

Whenever you name an issue or pull request to the user, give its number and title ("#36 New collaborators join the team"), never the number alone.
