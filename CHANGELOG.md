# Changelog

All notable changes, newest first. Versions follow semver; a contract change (`contracts/`) is called out.

## Unreleased
### Added
- Cards and decks: `deck list`, `deck use <Deck>` (sheds a deck's cards into the Brainstem's agents folder; undoable),
  `summon <seed | seven words>` (sha256-checked, filed as a card, then loaded). MCP tools `deck_list`, `deck_use`, `summon`.
  Card data comes from RAPP's own SDK, pinned and run unmodified.
- `carry export/restore` moves the whole home RAR plus soul and memory; RAPP conformance check on every filing (`rapp: false` kept as is).
- Engineering skeleton: `fakes/`, `docs/adr/`, `runbooks/`, CODEOWNERS, SECURITY.md, CI gates, signed releases, nightly drift watch.
### Changed
- The Brainstem installer runs headless (it asks no questions) and is pinned with its own `--version brainstem-vX.Y.Z`;
  no pseudo-terminal. Updates are distribution-aware: only that Brainstem's own `brainstem-v*` tags, never `main`,
  never a retracted tag, never a downgrade.
- Contract: `contracts/brainstem-api.v1.md` now states the Brainstem's own userspace (from its RELEASING.md).

## 0.1.0
- First public cut: filing, orphans, log/undo, needs, Brainstem steward, connect/disconnect, MCP, contracts, parity with the Python reference.
