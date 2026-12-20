# Runbook: new agents aren't being filed
**Signal:** `rar-keeper orphans` keeps showing the same unfiled agents, or `service status` says the keeper isn't running.
1. `rar-keeper service status`; `rar-keeper service start` if needed.
2. `rar-keeper adopt --dry-run --json`: anything `held` says why (looks private, changed while filing, unreadable).
3. For a RAR filed by draft PR, check the PR is open and the branch pushed (`log` shows `pr`).
