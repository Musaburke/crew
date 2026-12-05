# crew

**For teams who each build with Claude Code in one GitHub repo.** crew shows every Claude who is working on what, stops two people building the same thing, and keeps everyone off `main`.

![What Claude sees when a session starts: a clash, a review waiting, who is on what, and what is up next](docs/images/session-start.png)

## Why

When two or three people each have Claude writing code in the same repo, things collide fast: two Claudes edit the same file, someone commits straight to `main`, nobody knows who picked up which issue. crew puts a few plain rules in place and makes every session start with the same picture of the team.

## What it does

- **Team status at the start of every session.** Clashes, reviews waiting for you and stale work come first, then who is on what and what is free to pick up. After time away it leads with "since you were last here".
- **Clash check before you start.** `/crew:start` looks at everyone's open work and stops if the issue would touch files someone else is changing, with three ways forward.
- **Visible from minute one.** Starting a task pushes a branch and opens a draft pull request, so the team sees the claim at once.
- **Alerts while you work, only when something is new.** A new clash, a review request, `main` changing a file you are editing, a shared file or the contract changing, or commits left unpushed for half an hour: Claude hears about it once, on your next message. Nothing is added when nothing is new.
- **A live clash catch.** Before Claude edits a file a teammate's open pull request is also changing, it asks once.
- **Claude knows crew so you don't have to.** Each session gives Claude a short guide to every crew command, so it suggests the right one at the right moment (resume your paused work, finish, ask for review, catch up) without you reading this page.
- **A guard on every edit.** No edits, commits or pushes on `main`, no force-pushes. Before Claude changes a file in someone else's area or a shared file, it asks you (or warns, or stays quiet: `/crew:guard ask|warn|off`).
- **Shared notes Claude reads.** Decisions, gotchas and agreed data shapes live in `docs/`, and Claude writes to them when it finishes a task.
- **A pull request check.** Linked issue, area label, shared files and secrets, using the rules on your main branch.
- **A status line** under your own: `crew · you #14 · Jon #12 · ⚠ clash types.ts · 1 review for you · guard ask`.

## Install

In Claude Code, in your repo:

```
/plugin marketplace add Musaburke/crew
/plugin install crew@crew
/crew:setup
```

Setup asks who is on the team and, if you like, how the work splits into areas. It writes `crew.json`, `docs/`, PR and issue templates, the PR check and GitHub labels, and adds crew to the project's `.claude/settings.json` so teammates are asked to install it when they open the repo. Commit those files through a pull request.

Needs Node 20+, git and the [GitHub CLI](https://cli.github.com) signed in (`gh auth login`). Works on macOS, Linux and Windows.

## Commands

| Command | What it does |
| --- | --- |
| `/crew:status` | Who is on what, clashes, reviews waiting, up next |
| `/crew:start <issue>` | Clash check, claim, branch, draft PR. Resumes your own paused work |
| `/crew:pause` | Push and leave a Done / Next / Watch out note on the issue |
| `/crew:finish` | Write decisions to `docs/`, merge the latest main, run your checks, mark the PR ready, ask for review |
| `/crew:review <pr>` | Review a teammate's PR against the issue and the shared notes |
| `/crew:merge` | Squash-merge your approved, green PR. `--urgent` skips the approval and flags it to everyone |
| `/crew:catchup` | What changed since you were last here |
| `/crew:guard [ask\|warn\|off]` | How edits outside your area are handled |
| `/crew:doctor` | Check the setup and fix what it can |

Teammates without Claude Code can use the same flow from a terminal: `npx --allow-git=root github:Musaburke/crew start 12`, `finish`, `status` and so on. Setup also writes the rules to `AGENTS.md` for other AI tools.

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

- crew only reads and writes through your own `git` and `gh`. Nothing is sent anywhere else.
- The guard covers Claude's edits and git commands. It cannot stop someone pushing to `main` from outside Claude: turn on branch protection in GitHub for that (public repos, or private repos on a paid plan).
- Without a review rule on the branch, crew reads approvals from each reviewer's latest review.

## Dashboard (coming)

A web view of the team (status, tasks and the plan, with changes going back to GitHub), signed in with GitHub, is in progress in [`dashboard/`](dashboard/).

![The crew sign-in page: a dark stepped fence of glass columns](docs/images/sign-in.png)

![The dashboard with sample data: three teammates' cards, one overlap shown in amber](docs/images/dashboard.png)

## Development

```
npm test        # unit and live guard tests
claude --plugin-dir ./plugin   # load your working copy in Claude Code
```

## Licence

MIT
