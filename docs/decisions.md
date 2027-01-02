# Decisions

Newest first. One entry per decision: date, who, what, why. Claude adds to this when finishing a task.

## 2026-12-29: New Overview, and a light mode for the whole dashboard
- **Who:** Musa, from the mockup Sayed agreed with; built overnight by Claude, for both to confirm (#147)
- **What:** Overview is three number cards made of thin bars (one group per task), an activity calendar and Needs you. The colour circle opens one menu: dark or light, Full or Calm background, 8 pairs or your own. It is saved on this device, like the colours. The sign-in page stays dark. The calendar's scale is fixed (updates, 1 finished, 2 or more) and a merged pull request made for a finished task counts once.
- **Shared shapes:** `DonePR.task` is the task a branch was made for. `Snapshot.oldTasks` lists tasks closed more than 30 days ago, from the same GitHub read, so Year has something to show. It still reaches back only as far as the 100 most recently changed issues.
- **For whoever writes styles next:** a colour that differs per mode is written `light-dark(light, dark)`. Faint fills use `rgb(var(--tint) / 0.08)` and sunk boxes use `--well`. A plain `rgba(255, 255, 255, …)` disappears in light mode.

## 2026-12-30: The guard reads more of what a shell would run
- **Who:** Musa's overnight security pass, built by Claude
- **What:** The guard now judges commands inside `$( )`, backticks and `<( )`, fills in variables set earlier in the same command, understands every refspec that can land on main (`:`, `heads/main`, `*`, `{a,main}`), and judges a repeated command once per repo. Heredoc bodies are text unless a shell gets them or they are saved as a `.sh` file. Quoted text given to `echo`, `grep`, `rg`, `cat` or `gh` no longer counts as a push, unless it is piped on or saved to a file.
- **Why:** An apostrophe in a heredoc hid every command after it. Replaying 3,913 past commands as if on main, the old guard missed 10 commits that way.
- **Limit:** It is a safety net for an honest assistant, not a wall. It can't see inside scripts, `python -c` or variables set elsewhere. `git restore`, `git stash pop`, `find -delete` and `xargs rm` on main are not stopped, though a commit after them is. Only GitHub branch protection really locks main.

## 2026-12-29: Solo mode: one person's chats claim tasks from each other
- **Who:** Musa (grill, 22 Dec), built by Claude overnight
- **What:** crew.json `"mode": "solo"` (#139); left out, or anything else, means team. Setup asks "team or solo". In solo, `crew start` first claims the task for that chat in `<shared .git>/crew/claims/<issue>.json`, and a second chat is refused, also when it would only resume. An edit on a task's branch claims that task too, and the guard asks once when another live chat has it. A claim ends with the chat, on pause or merge, or after 45 minutes without a tool call. Solo has no review, no collaborators joining, no version comment, no "since you were last here" digest. `crew idea` saves or lists issues labelled `idea`. Notes stay in `docs/notes.md`. Solo setup changes no settings file: the status line is only offered.
- **Why:** GitHub sees one login, so two chats of one person looked like one and the second simply resumed the first one's task. The claim is made before anything changes on GitHub or in git, under a lock, and a claim that can't be saved is refused rather than allowed. Team repos never make or read a claim; tests check that.
- **Cost:** the session-start text on the same sample board is 1,583 characters (about 400 tokens) in solo, against 2,904 for a team's first chat of the day and 1,838 after that. The hooks add no text unless there is something to say.
- **Limit:** claims are per clone on one computer. Two clones, or a second computer, don't see each other's. Files a shell command writes don't claim or ask. The guard asks once: after a yes, or with the guard on warn or off, the second chat can go on editing that branch. Only `crew start` is a hard stop.

## 2026-12-22: Task order uses GitHub's own "blocked by" links
- **Who:** built on the replay branch, for Musa to confirm
- **What:** A free task with an open blocker leaves Up next for its own "Waiting on another task" list. `crew start` stops on it unless given `--ok-blocked`. In a plan file, `"after": ["title"]` makes the links. When the links can't be read, nothing counts as blocked.
- **Why:** Up next offered tasks that could not be started. GitHub already stores and shows this relation, so crew adds no marker of its own. The `blocked` label still works, for things waiting on something that isn't an issue. Not built: showing it in the dashboard.

## 2026-12-22: Each person's crew version is one comment on the crew board
- **Who:** Claude, for Musa to confirm
- **What:** At session start crew writes its version in one `crew:version` comment by that person on the crew board, and edits it when the version changes (#137). Members shows it, and flags anyone behind the newest version known here: the dashboard server's own, or a teammate's. No crew board: nothing is written.
- **Why:** GitHub is crew's only store, and only the person's own crew knows its version. The server adds its version when it answers, not the build: CI compares the committed build with the source, so a version inside it would fail every version PR.

## 2026-12-22: A person's own chats see each other, on their computer only
- **Who:** Musa (with Claude)
- **What:** The first slice of solo mode (#139) that also helps teams. The guard notes which files each chat edits, in the .git folder all worktrees share. A second chat changing the same file is asked once. `crew start` refuses to switch branch in a folder where another chat is working, and `--worktree` starts the task in a folder of its own. Same-file clashes between people now say whether git can merge the two versions (`git merge-tree`, in memory).
- **Why:** GitHub knows people, not chats, so two chats of one person looked like one. Claims that people have to make and release go stale; an edit is a claim by itself and runs out after 45 minutes. A chat that only reads never shows up, as decided for #139. Not built: the "team or solo" choice in setup, which changes the setup questions and is Musa's call.

## 2026-12-15: The dashboard's Go live runs end to end from one confirmation
- **Who:** Musa (with Claude)
- **What:** The Go live button (#132) asks once, in red, then the open page drives the steps: `goLive` opens the version PR, a new lead-only action `mergeRelease` merges it once its checks pass, then `goLive` with `only: "publish"` publishes once main's checks pass. The page asks again every 10 s while a step answers "wait" (checks running), stops with the reason on a failure and publishes nothing, and gives up waiting after 45 minutes. `mergeRelease` reads the PR fresh from GitHub and merges only if: it is on crew's own repo, the person is a lead, the title is "Release vX.Y.Z", the branch is `crew-release-vX-Y-Z` from the same repo (not a fork) into main, it has the `release` label, a lead opened it, all its checks passed, and its only changes are one `"version"` line in each of `package.json` and `plugin/.claude-plugin/plugin.json`. The merge is a squash of that exact commit (GitHub refuses if it moved). Closing the page loses nothing: pressing Go live again finds the already-open PR (no second one) and carries on; `only: "publish"` never opens a PR, it waits for main to show the version.
- **Why:** A Worker can't wait ten minutes for checks, but the page can, and every step is re-checked on the server on GitHub's current copy, so a stale or closed page can't merge or publish the wrong thing. A general "merge a PR" action would let a bug or a forged request merge any code to main, so the action only accepts what Go live itself made. Not built: a browser test of the button (the sample team never sees Go live); the steps are covered by tests of the server with GitHub stubbed.

## 2026-12-15: Guard reads commands the way a shell does (#125)
- **Who:** Musa (with Claude)
- **What:** The guard now cuts a command into simple commands with a quote-aware splitter (`splitTokens` in `plugin/scripts/guard.mjs`) instead of splitting on `&&`, `;` and `|` as plain text. A `cd` inside `( )` ends with the subshell, a command followed by `&` does not pass its `cd` on, `{ }` groups are read as the same shell, and the script in `sh -c` / `bash -c` is judged as commands of its own, in the folder it runs in. File arguments are read from the unquoted words, so `touch "a b.txt"` counts as a write. `decide` and `main` share one splitter (`splitParts`), so a git command judged in another repo matches the same text in both.
- **Why:** Five kinds of command wrote to main, or committed there, past the guard. Blanking quoted text kept `echo "a > b"` safe but also hid real writes. All seven shapes the generated tests had marked as known bugs now pass (the two false-stops among them), and those tests always run.
- **Limit:** A `cd` in one stage of a pipeline is not followed. Command substitution `$( )` stays inside its word and its commands are not judged on their own.

## 2026-12-14: Review is a repo setting, and Go live takes one confirmation
- **Who:** Musa (with Claude)
- **What:** crew.json has `review`: `off` (nobody has to approve, so the author merges their own work and nothing is flagged "merged without review"), `teammate` (anyone else on the team, the default) or `lead` (a lead's approval). `crew merge` and `crew finish` follow it. Go live now runs end to end from one confirmation: version PR, wait for its checks, merge it, wait for main's checks, publish; it stops with the reason when a step fails (`--no-wait` keeps the old two-step run). With review off, finishing a task merges it and offers Go live once. crew's own repo is set to `off`.
- **Why:** On a team where one person writes everything, review waits for nobody and "merged without review" nags forever. Go live asked for a yes at every step. A lead should choose per repo whether review is needed, and publishing stays a deliberate lead action with one clear confirmation. A lead changes it on the Settings page (Review before merging); turning it off asks first, in red, and every save is a commit to crew.json like the other settings. Not built yet: a per-person "can merge own work" list, and the dashboard's Go live button still opens the version PR and waits for a second press (a Worker can't wait for checks).

## 2026-12-13: Hosted dashboard: how the 8 audit findings were fixed
- **Who:** Musa (with Claude)
- **What:** One error boundary around every Worker route (answers JSON with the security headers, logs only the kind of failure). `/api/installed` allows 30 fresh GitHub lookups a minute per Worker instance and then answers 429; the plugin reads that as "unknown" and opens the local dashboard. `/auth/logout` stays `{"ok":true}` when GitHub revoked the token and adds `"revoked":false` when it didn't. `/webhook` answers 401 before reading anything if there is no signature header. Repo names made only of dots are refused. A bad state cookie fails sign-in before the one-time code is spent. `/api/report` returns only crew's own error strings. `#N` references and links in a report are defused with a zero-width space.
- **Why:** The audit (#127) found 8 low-severity problems, none giving access to anyone's data. Requiring sign-in for `/api/installed` was the other option, but the plugin asks it from a terminal before anyone signs in, so a cap was the smaller change. The cap is per Worker instance, not global, so it slows a spread-out caller down but does not stop one.

## 2026-12-08: Bug reports about crew, as you or anonymously
- **Who:** Musa (with Claude)
- **What:** `crew report` and the report skill (#105). Claude writes a bug report with crew's version, the OS, Node and the error. crew removes home paths, absolute paths, emails, secret-looking strings, and the repo's name, owner, team logins and the git user's name. It prints exactly what would be sent and sends nothing until a second run with `--send`. Under your name, the report is an issue on Musaburke/crew. With `--anonymous`, the hosted Worker's `/api/report` files it as the crew App. Its token is limited to crew's repo with issues:write only. The route refuses browsers (any Origin or Sec-Fetch-Site), takes only one strict JSON shape of up to 8 KB, and builds the issue text itself: no @mentions, no hidden comments. It is limited to 3 reports a minute per address. It fails closed: if the limiter is missing, nothing is filed.
- **Why:** People hit bugs in crew inside other repos, where opening an issue is a context switch and may show their name or project. Scrubbing and the preview mean nothing private leaves without the person seeing it. The fixed repo and token scope mean the endpoint can't be used to write anywhere else.

## 2026-12-08: Ideas are issues labelled idea, in their own list
- **Who:** Musa (with Claude)
- **What:** An idea is an issue with the `idea` label and no phase, owner or date (#107). The dashboard has an Ideas page. Anyone on the team adds an idea, and teammates back it with a 👍 (a reaction on the issue). The list shows most backed first. There is no approval step. A lead presses "Make it a task": the New task form opens filled in, and the same issue becomes the task. The idea label comes off, and the phase, owner and date go on. "Not doing" closes it as not planned with a comment. A lead closing someone else's idea must give a reason. Ideas never show in Tasks, the Plan, Up next or status. `crew start` refuses an idea for a member. For a lead, it takes the label off.
- **Why:** Ideas were getting lost inside a task, or posing as a never-ending phase. A phase is a goal with a deadline. A task is one piece of work with one owner. An idea is neither yet. Keeping it the same issue means its talk and backers carry over when it becomes a task.

## 2026-12-08: Two known gaps in the hosted dashboard, kept on purpose
- **Who:** Musa (with Claude)
- **What:** The page's CSP allows inline styles (`style-src 'unsafe-inline'`), and the rate limiter lets requests through if Cloudflare's limiter is missing or errors.
- **Why:** React sets inline styles for bar widths and colours, and scripts stay locked to the site, so injected styles can't read or send anything. A broken limiter that blocked everyone would be worse than one that briefly blocks no one; every call still runs with the person's own GitHub token and limits. Found in the full review; written down rather than changed.

## 2026-12-08: Go live publishes crew; the dashboard deploys on release
- **Who:** Musa (with Claude)
- **What:** Releasing crew and deploying the hosted dashboard are one step, Go live (#75). It is only on crew's own repo and only for a lead. Claude does it when told "go live"; there is also a Go live button on the dashboard's Overview. It suggests the next version (1.6.1 for fixes only, 1.7.0 for anything new; editable) and shows what changed. It always asks first, in red. If main isn't on that version yet, it opens a `crew-release-*` PR that changes only the version lines. Once that is merged and main's checks pass (Mac included), Go live publishes the `vX.Y.Z` release. The hosted dashboard deploys from the release, not on every merge. A lead's session briefing says how many changes are waiting. Open dashboards and the local dashboard move to the new version by themselves (#76). There is no auto-publish setting.
- **Why:** Teams get crew from tags, so a version only reaches anyone once someone deliberately publishes it. A button that publishes too early can't be taken back, so a lead always confirms. "go live" in Claude is the quick path. The server checks the repo, the lead, the version and main's checks on fresh GitHub data. The GitHub layer refuses releases and version files on any other repo.

## 2026-12-08: Team settings live in crew.json, changed by leads in the dashboard
- **Who:** Musa (with Claude)
- **What:** The Settings page (#74) changes `staleDays` and `checks` in crew.json, nothing else. A lead is checked in the page, on the server, and again against crew.json as GitHub has it at that moment. Each save is a commit, or a `crew-settings-*` PR when main is protected. The "delete branch once merged" setting is shown with a link to GitHub; crew never asks for admin access.
- **Why:** Settings that everyone's Claude and crew check read belong in the repo, where every change is visible and reviewable.

## 2026-12-07: A task's level is a priority label
- **Who:** Musa (with Claude)
- **What:** A task can be Urgent, High, Normal or Low (#33). It is stored as one GitHub label: `priority:urgent`, `priority:high` or `priority:low`. Normal means no label. The owner, an equal helper or a lead can change it, the same people who can change the date. Anything but Normal shows as a tag beside the title. Free tasks and `crew status`'s Up next list the most urgent first.
- **Why:** A label shows in GitHub, in `gh issue list` and to every teammate's Claude without reading the issue body, so Claude can rank work by it. A marker in the body (like the due date) would only be seen by crew.

## 2026-12-07: The team is crew.json's people plus the repo's collaborators
- **Who:** Musa (with Claude)
- **What:** Anyone with write, maintain or admin access to the repo is on the crew team, even if crew.json doesn't list them. They show by GitHub login with no area. People in crew.json keep their name and area. Someone removed from the repo drops out once the whole collaborator list has been read. The dashboard gets the list from the board read it already does. `crew status` reads it at most once an hour with one REST call and keeps it in `.git/crew/collaborators.json`. Doctor still checks crew.json as written for login typos.
- **Why:** crew.json was only filled at setup, so anyone added later (Sayed) was missing until someone edited it by hand (#36). Read-only collaborators never join. Without push access, or with more than 50 (dashboard) or 100 (status) collaborators, nobody is removed, because the list may be incomplete.

## 2026-12-07: The dashboard asks "anything changed?" before reading the board
- **Who:** Musa (with Claude)
- **What:** The page asks GitHub for the most recently updated issue with the last ETag every 15 s, and reads the whole board only on a change, or every 5 minutes. Live updates over webhooks (#46) come on top, for the hosted dashboard.
- **Why:** Reading the whole board every 30 s used up people's hourly GraphQL allowance (#29). A 304 doesn't count against the rate limit, so asking often is free and teammates' changes show faster than before.

<!-- ## YYYY-MM-DD: Short title
- **Who:**
- **What:**
- **Why:** -->

## 2026-12-29: Hide or remove a repo from the repo screen (#153)

- **What:** Hide is kept in the browser, per GitHub login, and changes nothing on GitHub. Remove depends on what GitHub says at that moment (checked in the Worker on every request). A repo admin (GitHub `ADMIN`, not maintain, not a crew lead), or someone who is the whole team, deletes crew: a `crew-remove-*` pull request takes out crew.json, the crew check, crew's part of AGENTS.md, CLAUDE.md and .claude/settings.json, and templates still exactly as setup wrote them. The team's docs stay unless "also delete board, notes, labels" is ticked; then the board is closed and crew's labels deleted straight away. Anyone else leaves: their login goes in crew.json `left`, so write access doesn't add them back.
- **Why:** Deleting files should be something a person reads and merges. Without `left`, a collaborator who removed themselves would be on the team again at once.

## 2026-12-29: A waiting review shows until reviewed, and is said once per chat
- **Who:** Musa (overnight run, #150)
- **What:** The dashboard shows a banner on every page and a count on Pull requests while a review is asked of you. Claude Code says it once in each chat (who, since when); the status line keeps a `●` marker. Drafts and `review: off` show nothing. No new emails or pushes. The snapshot's PR gained `reviewers` (everyone still asked; `reviewer` stays the first).
- **Why:** Reviews were easy to miss, but repeated alerts are spam. In `notified.json`, a `chat:<id>|…` key is per chat and kept 30 days; other keys keep the 12 h rule.

## Images in messages live in Workers KV, and a note holds only `[image:<id>]` (#30, 2026-12-29)

- Workers KV, not R2: KV on the free plan refuses writes when full and can never bill.
- The note text holds `[image:<32 hex>]`, never a link, so GitHub shows a short word instead of a broken picture. The dashboard turns it into the image for the repo it is showing.
- Viewing needs a sign-in that can see the repo (checked with GitHub, kept 60 s). Uploading needs push access and the crew App on the repo. Type comes from the bytes; no SVG; 5 MB.
- Hosted dashboard only. Deleting a note does not delete its image yet.
- One repo owner keeps at most 100 MB (2027-01-02), counted from the size on each key. Anyone can install the App, so the shared 1 GB needs a per-owner cap. Several accounts together can still fill it.
- Images and live rooms go by the repo's GitHub number, not its name (2027-01-02), so renaming a repo keeps both. Images saved before that are still read under the old name.

## 2026-12-30: Signing out ends both GitHub tokens
- **Who:** Musa (overnight run, security pass)
- **What:** Sign-out spends the refresh token, revokes the access token that gives, and keeps the new refresh token nowhere (`endSession` in `worker/src/auth.ts`). If GitHub can't be reached it still revokes the access token and answers `revoked: false`.
- **Why:** GitHub's docs say revoking a token ends that one token, but that using a refresh token ends it and the old access token. Deleting the whole grant would also sign the person out on their other devices.
## 2026-12-30: Strangers' text never reaches Claude
- **Who:** Musa (overnight run, security pass)
- **What:** `crew status` and session start only count open pull requests from people outside the team. They no longer show the title, stand in for a teammate's task or raise a clash. If one asks for your review you still hear about it, by number. Catch-up does the same for issues that mention you. `clean()` also drops invisible characters and half-open tags.
- **Dashboard and `start` too:** a pull request's branch name and "Closes #5" only count when a teammate opened it, or its branch is in this repo (that needs push access). Otherwise it is listed under its real author and touches no task, card or clash. Once merged, it counts for its task. `start` ignores strangers' pull requests, so they can't make a task look taken or undo a claim.
- **Why:** On a public repo anyone can open a pull request or issue, and its title would sit in every teammate's session. New issues already worked this way.
