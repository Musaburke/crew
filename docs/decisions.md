# Decisions

Newest first. One entry per decision: date, who, what, why. Claude adds to this when finishing a task.

## 2026-12-07: The dashboard asks "anything changed?" before reading the board
- **Who:** Musa (with Claude)
- **What:** The page asks GitHub for the most recently updated issue with the last ETag every 15 s, and reads the whole board only on a change, or every 5 minutes. Live updates over webhooks (#46) come on top, for the hosted dashboard.
- **Why:** Reading the whole board every 30 s used up people's hourly GraphQL allowance (#29). A 304 doesn't count against the rate limit, so asking often is free and teammates' changes show faster than before.

<!-- ## YYYY-MM-DD: Short title
- **Who:**
- **What:**
- **Why:** -->
