<!-- crew -->
## Several chats, one person (crew, solo)

One person works here with several AI chats at once. These rules keep the chats from overwriting each other.

1. **Never work on main.** Every change goes on its own branch and through a pull request.
2. **Take a task before you change files.** `/crew:start <issue>` claims it for this chat; if another chat has it, pick another. Questions and reading need no task.
3. **One chat, one folder.** When another chat is working in this folder, start with `--worktree`.
4. **Ideas** are issues labelled `idea`. **Notes** and gotchas go in `docs/notes.md`, decisions in `docs/decisions.md`: skim both before starting.
5. **Push often**, then finish and merge once checks pass. Nobody reviews.
