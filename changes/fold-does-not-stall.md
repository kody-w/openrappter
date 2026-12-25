### Fixed

- **Taking in a repository with many branches no longer silences the gateway for seconds.** A fold started Git twice for each
  branch, and undoing one once for each, while the gateway answered nobody; other members saw it vanish during a check-in.
  Both now ask Git once for all branches, with the same checks as before.
