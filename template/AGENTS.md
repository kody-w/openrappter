# This RAR is kept by RarKeeper

This is a RAR (RAPP Agent Registry): single-file agents under `agents/@{{OWNER}}/`, each with a `__manifest__`, and
a `registry.json` built from them (`python3 build_registry.py`; `--check` fails when it's stale).

RarKeeper looks after it: it files agents found on this computer into
`orphans/@{{OWNER}}/` (recorded in `orphans/index.json` with where each came from and its sha256), and every change
has an undo. Use it through MCP (`rar-keeper mcp`) or the shell (`rar-keeper help --json` lists every command).

- What's here: `rar-keeper summary`. Anything unfiled on this computer: `rar-keeper orphans`.
- File a new agent: `rar-keeper adopt`. Undo: `rar-keeper undo --last`.
- RARs you don't own change only by a draft pull request, after the owner says yes. Never commit secrets.
