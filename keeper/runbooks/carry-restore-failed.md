# Runbook: a carry restore didn't answer
**Signal:** `carry restore` exits 3 (`answers: false`).
1. `rar-keeper brainstem status`: sign-in needed? Follow `rar-keeper needs`.
2. `rar-keeper undo <id>` puts back anything the restore replaced (kept under `~/.rar-keeper/carry/`).
3. Re-run with the bundle or the RAR folder; the bundle is plain JSON (`rar-carry/1`) and every file has its sha256.
