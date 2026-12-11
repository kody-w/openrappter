# 6. Rewind

Put any AI's setup (Claude Code, Codex CLI, Copilot CLI, a Brainstem) back to how it was on a given day, with an exact
Undo of the rewind itself.

## How it works (the Git idea)

- The open core already keeps a hash list of each harness: `openrappter --find --harness` writes
  `~/.openrappter/record/harness/<tool>.json` (every file, folder, hook and server, with its hash).
- `keeper snap <tool>` asks the core to look, then keeps a copy of every file in that list in a private store,
  `~/.openrappter/keeper/store/<sha256>` (the object store), and a line in `~/.openrappter/keeper/reflog.jsonl` saying
  which set was live when (the reflog). It recomputes the core's own hash from the copies; a mismatch is logged.
- `keeper rewind <tool> <YYYY-MM-DD>` finds the last set kept on or before that day. Before touching anything it snaps
  the current set (that is the Undo), then writes every file back and removes files added since.
- `keeper unrewind <tool>` puts back the set from just before the last rewind, the same way.
- Hooks and servers live inside settings files; those files are restored whole.

Safety: rewind writes only in a test HOME. With the real HOME it stops unless `KEEPER_REAL=1` is set, and it never
writes outside HOME. The keeper never imports core code; it runs the core's command and reads its Record files.

## Proofs (fake temp HOME only)

`python3 -m unittest discover -s tests`: 2 of 2 rewind tests pass (7 of 7 overall).

- Three versions of a test `~/.claude` on three days (CLAUDE.md changed each day, a skill folder changed, a file
  added on day 2, a second skill added on day 3). 3 of 3 snaps matched the core's hash list.
- Rewind to day 2: the folder is byte-identical to version 2 (sha256 of every file), and the day-3 skill is gone.
- Undo the rewind: byte-identical to version 3.
- With the real HOME, the guard refuses before anything is read or written.

The real `~/.claude`, `~/.codex` and `~/.copilot` were never written.

Free tuition: Git's content-addressed object store and reflog (every move is recorded, so every move can be undone);
NixOS and Silverblue generations (roll back the whole set, not file by file).
