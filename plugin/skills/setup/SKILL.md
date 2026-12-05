---
name: setup
description: Set crew up in this repo - ask who is on the team and how to split the work into areas, then write crew.json, shared docs, PR and issue templates, the PR check, labels and project settings so every teammate's Claude follows the same rules. Use when the user says set up crew, add crew to this repo, or crew says this repo has no crew.json.
---

# Set up crew

Ask one question at a time, with your suggested answer first. Keep it quick: most teams answer in under two minutes.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" suggest`. It prints the repo, main branch, the user's login, collaborators, top folders and package scripts, and any existing crew.json (if so, this is an update: start from it and ask only what changed).
2. **Team.** Suggest the collaborators as the team. For each person: name (as they like to be called) and GitHub login.
3. **Areas** (optional). Suggest areas from the folders (for example search = src/server/**, site = src/pages/** + src/components/**), and who owns each. Say clearly that areas are optional: without them crew still spots clashes from files alone. Skip if the user is unsure.
4. **Shared files.** Suggest files everyone depends on (types, contract, lockfile, config: for example src/lib/types.ts, package.json, docs/contract.md). Edits to these always ask first.
5. **Commands.** From package scripts suggest test, lint and build commands (finish runs them; the PR check runs test).
6. Write the answers to a temp JSON file shaped like:
   {"mainBranch":"main","people":[{"name":"Musa","github":"musa-login","area":"site"}],"areas":{"site":{"paths":["src/pages/**"]}},"shared":["src/lib/types.ts"],"commands":{"test":"npm test","build":"npm run build"},"staleDays":2}
   Then run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" setup --answers <file>`. It never overwrites existing docs or templates. It pins the PR check to this crew version.
   If its warnings name a login that is not a collaborator, ask the user: a typo (fix crew.json and run setup again) or someone still to invite.
7. **Status line.** Ask: "Add crew's line to your Claude Code status line? It goes under your current one; remove any time." On yes: `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" statusline --install`.
8. Show what changed, then commit it on a branch and open a PR (`git switch -c crew-setup`, commit, push, `gh pr create`) so teammates get it through review. Main is protected by the guard from now on.
9. End with a short checklist for the user:
   - Teammates: open the repo in Claude Code after this merges and accept the crew plugin prompt (or run `/plugin marketplace add Musaburke/crew` then `/plugin install crew@crew`).
   - Optional dashboard: the GitHub App link, once it exists.
   - First task: /crew:start.
