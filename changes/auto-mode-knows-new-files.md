### Fixed

- Auto mode stops less while an AI tries out what it made: it knows that `(cd folder && ...)` moves nobody outside the brackets, and that a file which came to be during your conversation is none of yours from before.
- Auto mode runs a command that only looks at files in the folder without a second look, and an answer by Claude Code no longer waits for Claude Code to close: together some seconds on every task.
- Nor does it ask before a command changes a file that git has exactly as it is: nothing of it can be lost.
