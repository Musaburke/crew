# Decisions

Newest first. One entry per decision: date, who, what, why. Claude adds to this when finishing a task.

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
