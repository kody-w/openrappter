# Runbook: a Brainstem update failed
**Signal:** `log` has an `update` that ended with `rolled_back`, or `brainstem status` shows an unexpected `version`.
1. `rar-keeper brainstem update --check --json`: which distribution, which tag, what's installed.
2. If the rollback didn't finish: `rar-keeper brainstem rollback`, then `brainstem status`.
3. Restore data only from `~/.rar-keeper/backups/` or the RAR's `brainstems/` copy; both hold no secrets.
4. Mark the tag retracted (`RETRACTED` in `src/brainstem.rs`) if the distribution withdrew it; ship a patch release.
