# crew

## Goal
crew is for teams who each build with Claude Code in one GitHub repo. It shows every Claude who is working on what, stops two people building the same thing, and keeps everyone off `main`. Setting it up and joining a team should take one "yes" and, at most, one code pasted on GitHub, on any computer.

## How we work
- Musa leads. Every change is an issue, then a branch and a pull request (crew's own rules, in AGENTS.md).
- Work is split into two phases (GitHub milestones). **Fixes go in Make crew solid; new features go in Upgrade the dashboard.**
- Inside a phase, take `priority:high` first, then the rest from the top of the list below.
- Decisions with their reasons are in `docs/decisions.md`, gotchas in `docs/notes.md`, agreed data shapes in `docs/contract.md`.

## Phase 1: Make crew solid (due 2026-12-14)
**What it's for:** fix the setup problems Sayed hit joining bettertravels, so a new teammate on any computer gets set up without help. Nothing new is added here, only things that break or confuse people.

Done so far: the guard reads commands right (#27 cd into another repo, #55 `2>/dev/null`); new collaborators join the team by themselves (#36); the dashboard stopped hitting GitHub's rate limit (#29) and its "Something went wrong reading GitHub" (#39); new tasks get their real number (#50); the first-chat hello shows once (#48); issues are named with their title (#47); a lead who works alone can merge (#54); setup offers the crew App and a teammate without it is told why (#23, #24); new teammates see the dashboard tour (#22); Windows setup works from crew's own prompts, without WSL or admin (#25).

**Still open:** nothing. Phase 1 is done.

## Phase 2: Upgrade the dashboard (due 2026-12-30)
**What it's for:** new things in the team dashboard (hosted at crew-dashboard.muburke07.workers.dev, or local). Only once Phase 1's fixes are in.

Done so far: live updates (#46), switching repos on a phone (#44), anything hidden can be brought back (#38), no-deadline tasks (#34), task levels (#33), free tasks sorted by phase (#32), a task's GitHub comments in its Talk box (#35), descriptions on checklist steps (#31).

**Still open:**
- #125 Guard reads subshells, background jobs, sh -c scripts and quoted file arguments (draft PR #134) and #132 Dashboard Go live runs end to end from one confirmation (draft PR #135): both built, waiting for review.
- #30 Attach images to messages: parked as a low-priority question. The options and their costs are in the issue. Don't start it without asking Musa.

## Decisions behind the order
- **Dashboard updates: Stage 1, then Stage 2.** Stage 1 (#29) made polling cheap: ask GitHub "anything changed?" with an ETag every 15 s, read the board only on a change. Stage 2 (#46) added webhooks for the hosted dashboard on top, with Stage 1 as the fallback and for the local dashboard. Cheap first, because the rate limit was locking people out; live second.
- **Fixes before features.** A teammate who can't get set up can't use any feature, so Phase 1 comes first even where a Phase 2 task looks quick.
- **Not in a phase:** #26 Ideas inbox collects ideas that aren't tasks yet; #28 crew board is the dashboard's pinned notes issue (keep it open, it isn't work).

## What should I work on?
Both phases are done (left: #125 and #132, finished drafts waiting for review, and #30, a parked question). Ask Musa what comes next, or check `crew status` for new free tasks. If you want to build something not listed, write an issue for it first and say which phase it belongs to: fixes in Make crew solid, features in Upgrade the dashboard.
