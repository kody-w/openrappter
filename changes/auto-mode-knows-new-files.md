### Fixed

- Auto mode stops less while an AI tries out what it made: it knows how the AI left each file, and that `(cd folder && ...)` moves nobody outside the brackets. A file you touch or save after that is yours again, and it asks.
- Nor does it ask before a command writes over a file that the last commit has byte for byte: nothing of it can be lost.
- Auto mode runs a command that only looks at files in the folder without a second look, and an answer by Claude Code no longer waits for Claude Code to close: together some seconds on every task.
