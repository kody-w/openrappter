### Added
- `raptr` in a terminal now works like the other AIs that live there: a box to type in, each step shown while it happens, Esc to stop, messages that wait their turn, `@file`, `!command`, `/commands` with Tab, and conversations to go on with (`raptr -c`, `/resume`). It reads the notes of the project you are in (`AGENTS.md` or `CLAUDE.md`).
- `raptr -p "…"` does one task with all its tools and prints only the answer. It takes what is piped in, and `--json` gives the steps too. `-m` chooses the model.
- The Shell agent can change one exact text in a file, search files, and read a long file page by page.

### Changed
- In the terminal answers are said aloud on a Mac only after `/voice on`. The text meant for hearing no longer stands under each answer.
