# crew

**For teams who each build with Claude Code in one GitHub repo.** crew shows every Claude who is working on what, stops two people building the same thing, and keeps everyone off `main`.

**Live:** https://crew-dashboard.muburke07.workers.dev (sign in with GitHub, or open the sample team)

![What Claude sees when a session starts: a clash, a review waiting, who is on what, and what is up next](docs/images/session-start.png)

## Why

When two or three people each have Claude writing code in the same repo, things collide fast: two Claudes edit the same file, someone commits straight to `main`, nobody knows who picked up which issue. crew puts a few plain rules in place and makes every session start with the same picture of the team.

## What it does

- **Team status at the start of every session.** Clashes, reviews waiting for you and stale work come first, then who is on what and what is free to pick up. After time away it leads with "since you were last here".
- **Clash check before you start.** Before a task starts, crew looks at everyone's open work and stops if it would touch files someone else is changing, with three ways forward. Where two people already change the same file, it tries the merge in memory and says whether git can combine the two versions.
- **Visible from minute one.** Starting a task pushes a branch and opens a draft pull request, so the team sees the claim at once.
- **Alerts while you work, only when something is new.** A new clash, a review request, `main` changing a file you are editing, a shared file or the contract changing, or commits left unpushed for half an hour: Claude hears about it once, on your next message. Nothing is added when nothing is new.
- **Tasks in the right order.** A task that is "blocked by" another open issue on GitHub stays out of Up next, and `start` says what it waits for. Tell Claude the order when you plan, and it links the tasks.
- **A live clash catch.** Before Claude edits a file a teammate's open pull request is also changing, it asks once.
- **Your own chats don't trip over each other.** Run several Claude chats on one repo and crew notices when two change the same file, across worktrees too, and asks once. It won't switch branch in a folder where another chat is working: the new task gets a folder of its own. This stays on your computer and uses no tokens until there is something to say.
- **Claude knows crew so you don't have to.** Each session gives Claude a short guide to crew, so it does the right thing at the right moment (sets up your task, resumes paused work, sends it for review, catches you up) without you reading this page.
- **A guard on every edit.** No edits, commits or pushes on `main`, no force-pushes. Before Claude changes a file in someone else's area or a shared file, it asks you (or warns, or stays quiet: say "just warn me" or "turn the area check off").
- **Shared notes Claude reads.** Decisions, gotchas and agreed data shapes live in `docs/`, and Claude writes to them when it finishes a task.
- **A pull request check.** Linked issue, area label, shared files and secrets, using the rules on your main branch.
- **A status line** under your own: `crew · you #14 · Jon #12 · ⚠ clash types.ts · 1 review for you · guard ask · crew v1.8.1`. The dashboard's Members page shows which crew version each person runs and flags anyone behind.

## Install

In Claude Code, in your repo:

```
/plugin marketplace add Musaburke/crew
/plugin install crew@crew
```

Then open a new chat. Claude asks whether to **set up crew for this repo**, for a team or just for your own chats (solo). Answer, and that is the setup:

- crew writes `crew.json` (the team from the repo's collaborators, shared files and test commands from the code), `docs/`, PR and issue templates and the PR check, and commits them to `main` (a pull request instead if `main` is protected).
- If you have no GitHub CLI signed in, you paste one code on GitHub and click **Authorize**. If the crew App isn't on the repo yet, its install page opens with the repo picked: click **Install**.
- Teammates pull, open the repo in Claude Code and accept the crew plugin prompt.

Say no and crew stays off in that repo and never asks again (it asks at most twice if you don't answer). crew never runs in a repo nobody said yes to. Change the team, leads or areas later by asking for "crew setup".

Needs git. Node 20+ is downloaded into your own folder if it's missing (no password), and the GitHub CLI is optional: crew uses it when it's signed in, else its own sign-in. Works on macOS, Linux and Windows. On Windows crew needs nothing beyond what Claude Code already uses (Git for Windows and its Git Bash): no WSL, no admin rights, and Node goes in your own folder if it's missing. `crew doctor` names any missing piece and the command that fixes it.

### Joining a team that already uses crew

1. Pull the latest `main` of the repo.
2. Open the repo folder in Claude Code. It asks whether to install the **crew** plugin (the repo asks for it): say yes. No prompt? Type `/plugin marketplace add Musaburke/crew`, then `/plugin install crew@crew`.
3. Open a new chat. If crew needs you signed in to GitHub, Claude shows a code: paste it on the GitHub page that opens and click **Authorize**.
4. That's it. The team dashboard opens by itself the first time. Tell Claude what you want to work on.

### Solo: one person, several chats

Working alone with several Claude chats? Pick solo. Each chat takes a task, and a second chat can't take or resume the same one while the first is active. A chat shows up only once it changes a file or takes a task. Ideas are GitHub issues labelled `idea` ("save this as an idea"), notes go in `docs/notes.md`, and the dashboard works as for a team. There is no review and there are no teammate steps, and setup changes none of your settings files. In `crew.json` it is `"mode": "solo"`. It covers the chats and worktrees of one clone on one computer.

## Using it

You don't need to know any of crew's words. Just work with Claude as usual:

- Ask for something new ("add a login page") and Claude sets it up as a task, so the team sees you're on it, then gets going.
- When the work looks done, Claude offers once to send it for review. When it's approved and the checks pass, Claude offers to merge it.
- Your first chat opens the team dashboard by itself, with a How crew works page and a short Get set up list. A lead with no plan yet gets one offer to set it up ("tell me what you're building and by when").
- Leads can change the plan and anyone's tasks; everyone else changes their own. The same rule holds in the dashboard and through Claude.

Plain words work too: "what should I work on?", "I'm stopping for today", "review Ana's PR", "open the dashboard", "here's our plan".

| Skill | What it does |
| --- | --- |
| `dashboard` | Opens the team dashboard in your browser, live from GitHub |
| `plan` | Turns a plan into phases (milestones) and tasks (issues), after you agree the list |
| `status` | Who is on what, clashes, reviews waiting, up next |
| `start` | Clash check, claim, branch, draft PR. Resumes your own paused work |
| `pause` | Push and leave a Done / Next / Watch out note on the issue |
| `note` | "Tell Sayed the API changed": a note on the crew board. A note to one person pings them on GitHub |
| `finish` | Write decisions to `docs/`, merge the latest main, run your checks, mark the PR ready, ask for review |
| `review` | Review a teammate's PR against the issue and the shared notes |
| `merge` | Squash-merge your approved, green PR. `--urgent` skips the approval and flags it to everyone |
| `catchup` | What changed since you were last here |
| `guard` | How edits outside your area are handled (ask, warn or off) |
| `doctor` | Check the setup and fix what it can |

Each is also a slash command (`/crew:status`), and teammates without Claude Code can run the same flow from a terminal: `npx --allow-git=root github:Musaburke/crew start 12`, `finish`, `status` and so on. Setup also writes the rules to `AGENTS.md` for other AI tools.

## Dashboard

Say "open the dashboard" and Claude opens it in your browser: Overview, your tasks, every task by person, pull requests, the plan as a roadmap, ideas for later, members and how their work overlaps, notes, history and settings. Changes you make there (who has a task, dates, phases, the written plan for leads, new tasks, notes, accepting a handover) go straight to GitHub as you, so everyone sees the same thing.

- **On your computer** by default: a local server signed in as you (through gh, or crew's own sign-in). No token leaves your machine.
- **Hosted, on any device** once a repo admin installs the [crew dashboard GitHub App](https://github.com/apps/crew-dashboard/installations/new) on the repo (once, only that repo). Then "open the dashboard" opens https://crew-dashboard.muburke07.workers.dev, everyone signs in with GitHub, and phones can add it to the Home Screen. It acts as each person with their own GitHub access, sees only repos the App is installed on, and stores nothing on the server: the sign-in lives in an encrypted cookie in your browser, and signing out revokes it.
- The written project plan is `docs/plan.md`. Leads edit it on the Plan page (one commit to `main`, or a pull request if `main` is protected), and **History** shows every earlier version and what each save changed, with Restore for leads.
- Overview opens on a Today band in your own colours: what needs you, what the team did since you were last here, and the numbers.
- Notes: a Team tab keeps everything said to the whole team (Decisions only is one tick away), a search box finds old notes, a note can go to several people at once, and 👍 says "seen, agreed" without a reply.
- Several people can work on one task: the owner adds helpers, who see it in their My tasks. Tick "Same rights" and a helper can change its status, date and checklist too; only the owner or a lead hands the task itself on.
- The roadmap shows the phases in order as steps, with "You are here" on the current one. Once there are phases, every new task picks one; open tasks with no phase (made by Claude, or left by a removed phase) wait in a list under the phases. Pull requests has a History tab of merged and closed ones.
- Adding or editing a task, a phase, a note or the written plan opens one card in the middle of the screen. Required fields have a *, the rest say optional. Press N anywhere for a new task.
- Each task has a Talk box: messages there are ordinary notes about the task, so they also show in Notes (one inbox). Leads can drag tasks between phases on the Plan page.
- The tour runs on a sample team, so every page has something to show, then brings you back to your own dashboard.
- Leads can rename a phase, move its deadline or remove it from the Plan page (its tasks stay, with no phase). Saving the plan or changing a phase offers Undo.
- On a keyboard, press `?` for shortcuts: `1` to `9` and `0` open the pages, `/` searches tasks.
- Ideas are things the team might do later: anyone adds or backs one, and a lead turns it into a task.
- Settings lets a lead change after how many quiet days work counts as stale, and the check commands, in `crew.json`.
- Tap any group's heading to fold it; it stays folded.
- GitHub is the only store: tasks are issues, phases are milestones, notes are comments on a pinned "crew board" issue.
- Every change is checked against the team's rules again on fresh GitHub data before it's written, so nobody overwrites someone else's change.
- Leads (`leads` in `crew.json`) can hand out any task and change the plan; everyone else changes their own work.

## Handoffs and notes

- **Handoffs write themselves.** When a chat that did work on a task branch ends, crew posts a handoff to the crew board from git alone (no model, no tokens): Done (this chat's commits), Next and Watch out (two lines Claude keeps as it works), Changed files, and files not committed yet. At most one per task per hour: a newer chat adds to the last one.
- **Notes reach the right person.** A note to one person @mentions them, so GitHub notifies them; notes to everyone and handoffs mention nobody. Unread notes show as `✉ N` in the status line, and Claude mentions a new one once.
- **Nothing is lost offline.** A note or handoff that can't be posted waits in an outbox and is sent at the next chat start, never twice.

## crew.json

```json
{
  "mainBranch": "main",
  "people": [
    { "name": "Amira", "github": "amira-gh", "area": "site" },
    { "name": "Jon", "github": "jon-gh", "area": "search" }
  ],
  "areas": {
    "site": { "paths": ["src/pages/**", "src/components/**"] },
    "search": { "paths": ["src/server/**"] }
  },
  "shared": ["src/lib/types.ts", "package.json"],
  "commands": { "test": "npm test", "build": "npm run build" },
  "staleDays": 2
}
```

Areas are optional: without them crew still spots clashes from files alone. [Full schema](crew.schema.json).

## Good to know

- Light on tokens: the session-start summary is a few hundred tokens, and mid-session alerts add nothing unless something new needs you.

- The plugin reads and writes through your own `git` and either `gh` or crew's own GitHub sign-in (kept in `~/.config/crew/auth.json`, readable only by you). The only other call is asking the hosted dashboard whether the crew App is installed on this repo (it sends the repo's name, never a token), and an anonymous bug report, only when you send one.
- In a repo without `crew.json`, crew makes no network calls and writes nothing; the only thing it does is ask once. Your "no" is kept on your computer only (`~/.claude/crew/declined.json`).
- The guard covers Claude's edits and git commands. It cannot stop someone pushing to `main` from outside Claude: turn on branch protection in GitHub for that (public repos, or private repos on a paid plan).
- It reads git commands and the common ways a shell writes files (redirects, `cp`, `mv`, `sed -i` and the like). It does not see a script that writes files itself, or `gh api` calls that change the repo on GitHub. It's a guard rail for Claude, not enforcement: branch protection is what holds.
- Without a review rule on the branch, crew reads approvals from each reviewer's latest review.

Screens:

![The crew sign-in page: a dark stepped fence of glass columns](docs/images/sign-in.png)

![The dashboard with sample data: three teammates' cards, one overlap shown in amber](docs/images/dashboard.png)

![A thread open beside the Notes page, sample data: Jon's note and three replies read like a chat, with the reply box at the bottom](docs/images/threads.png)

## Found a bug?

[Open an issue](https://github.com/Musaburke/crew/issues/new). Or tell Claude "report a crew bug". crew writes the report for you with its version, your OS and Node, and the error. It takes out paths, repo names, logins and emails, and shows you exactly what will be sent. Then you send it under your GitHub name, or anonymously: an anonymous report goes through the hosted dashboard and is filed by the crew App, so no name is on it.

## Development

```
npm test        # unit and live guard tests
cd dashboard && npm run build:plugin   # rebuild the dashboard into plugin/server after changing it
claude --plugin-dir ./plugin   # load your working copy in Claude Code
cd worker && npm run deploy      # the hosted dashboard (Cloudflare Worker); secrets come from scripts/create-app.mjs
```

## Licence

MIT
