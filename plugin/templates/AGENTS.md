<!-- crew -->
## Working together (crew)

Several people build in this repo at the same time, each with their own AI assistant. These rules keep the work from colliding.

1. **Never work on main.** Every change goes on its own branch and through a pull request.
2. **Claim before you code.** Pick an open issue, assign yourself, add the `doing` label, then branch as `<github-login>/<issue>-<short-name>`. With Claude Code: `/crew:start <issue>`. Without: `npx --allow-git=root github:Musaburke/crew start <issue>`.
3. **Check for clashes first.** Look at open pull requests and `doing` issues. If someone is changing the same files, talk to them before you start (`crew clash <issue>`).
4. **Stay in your area.** Areas and their folders are in `crew.json`. Files listed under `shared` affect everyone: change them only in a PR labelled `area:shared` that everyone has seen.
5. **Push often.** A draft PR opens when you start; push after each working step so the team sees progress.
6. **Name it, not just its number.** Say an issue or PR with its title ("#36 New collaborators join the team"), never "#36" alone.
7. **Write it down.** Decisions go in `docs/decisions.md`, gotchas in `docs/notes.md`, agreed data shapes in `docs/contract.md`. Read all three before starting.
8. **Finish and review.** Merge the latest main, run the checks, mark the PR ready and ask a teammate to review, unless `crew.json` has `review: off` (`crew finish`). The author merges once approved (`crew merge`).
9. **No force-pushes**, ever, on a branch someone else uses.
