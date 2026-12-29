### Added
- `openrappter agents`, `jobs`, `stop`, `logs` and other words people try say which command does that here, instead of asking the AI.
- `openrappter tools Git` shows what goes into that one agent.

### Changed
- `openrappter "Cron"` lists the scheduled jobs instead of asking for an action.

### Fixed
- A question on the command line that got no answer, or an agent that did not do what it was told, now ends with exit code 1, so a script or another AI notices.
