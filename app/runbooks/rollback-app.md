# Runbook: roll back an OpenRappter install

1. The installer keeps the previous app at `~/.openrappter/backups/OpenRappter-<time>.app` before it replaces it.
2. `ditto <that backup> /Applications/OpenRappter.app`, sign it with the same identity, then `open -g`.
3. Undo the kernel migration if needed: `openrappter migrate --undo <id>` (ids in `~/.openrappter/migrations/`).
4. Nothing the person knows is lost either way: it is kept in the Brainstem's `.brainstem_data/kept/`.
