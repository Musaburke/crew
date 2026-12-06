---
name: plan
description: Turn a project plan into phases (GitHub milestones, each with a deadline) and tasks (issues), shown in the crew dashboard. Use when the user says plan the project, here is our plan, set up the roadmap, add these tasks, break this into tasks, or pastes a plan or a list of features.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" plan:*)
---

# Plan the project

Keep it to one short exchange: the plan in, one list back, created on OK.

1. Read what the user gave (pasted text, a file, or a description). Read `crew.json` for the team's names and logins, and `docs/contract.md` if it has content.
2. Draft **phases** (2 to 5, each with a deadline and a one-line goal) and **tasks** under each (small enough for one person in a day or two). Use only what the user said or clearly implied. Don't invent features. If they gave no dates, ask one question: "When should the first version be done?", then space the phases evenly up to it.
3. Show it as one compact list: each phase with its deadline, its tasks under it with who (only if the user said) and a date (only if known). End with: "Add these to GitHub?"
4. On yes, write it to a temp file shaped like
   `{"phases":[{"title":"First version","due":"2026-12-20","goal":"Search works end to end","tasks":[{"title":"Search form","assignee":"login","due":"2026-12-12","body":"Done when: ..."}]}]}`
   and run `node "${CLAUDE_PLUGIN_ROOT}/scripts/crew.mjs" plan --file <file>`. It checks everything before creating anything, and reuses phases or tasks that already exist.
5. Say the one line it prints, and that the plan is in the dashboard's Plan page ("open the dashboard" opens it).
