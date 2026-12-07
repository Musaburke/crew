---
name: setup
description: Set crew up in this repo with no questions - the team from the repo's collaborators, shared files and commands from the code - then commit it to main (or a setup PR if main is protected). Also changes crew's settings later (team, leads, areas, shared files, commands). Use when the user says yes to "Set up crew for this repo?", says set up crew, add crew to this repo, change crew's team or areas, or crew says this repo has no crew.json.
---

# Set up crew

The user already said yes, so ask nothing more. Setup is one command; everything else is handing them a code or a link.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" auto-setup`.
2. If it says to run something first (sign-in): run each `run:` line yourself. `crew login` prints a code: give the user that code in one short line ("Paste this code on the GitHub page that just opened, then click Authorize"). Wait for them to say done, then run step 1 again.
3. If it exits with code 9 (the install page is open): tell the user in one line to check the repo is selected and click **Install**. Wait for them to say done, then run step 1 again.
4. When it prints "crew is set up", pass on its summary in 3 or 4 short lines, plus its last step (the crew App install link) if it printed one. Then end with: "Teammates: pull, open the repo in Claude Code and accept the crew plugin prompt."

## Changing settings later
When the user wants to change the team, leads, areas, shared files or commands:
1. Read `crew.json`. Ask only about what they want changed, one question at a time with your suggestion first. Areas are optional: without them crew still spots clashes from files alone.
2. Edit `crew.json` on a task branch (never on main) and open a PR labelled `area:shared`, as for any shared file: `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" gh pr create --label area:shared --title "<what changed>" --body "<why>"`.
3. New areas need their labels: `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" labels`.

Whenever you name an issue or pull request to the user, give its number and title ("#36 New collaborators join the team"), never the number alone.
