# Runbook: the Brainstem isn't answering
**Signal:** `rar-keeper brainstem status --json` shows `healthy: false`, or `log` has a `restart` entry that didn't recover.
1. `rar-keeper doctor --json`: read `checks` and `brainstem`.
2. `rar-keeper brainstem start`, then `rar-keeper brainstem status`. The keeper does this by itself every pass; if it
   keeps failing, read `~/.rar-keeper/logs/brainstem.log` and `installer.log`.
3. If it was just updated: `rar-keeper brainstem rollback`.
4. Never edit kernel files. If the Brainstem itself is broken, report it to its own repo with `doctor --json` attached.
**Afterwards:** a postmortem within 5 days and a test that would have caught it.
