# Runbook: "Your keeper isn't running"

1. `openrappter stack --json` shows `keeper: null` (not installed) or a path (installed but not answering).
2. Installed: OpenRappter runs `rar-keeper service start` by itself every 30 s. Check `rar-keeper doctor --json`.
3. Not installed: run the installer (`install.sh` / `install.ps1`); it installs the pinned keeper from `bundle.lock`.
4. Decision cards from the keeper wait in the box meanwhile; nothing is answered for the person.
