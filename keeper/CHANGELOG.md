# Changelog

All notable changes, newest first. Versions follow semver; a contract change (`contracts/`) is called out.

## Unreleased
### Added
- `carry export/restore` brings the rappters of OpenRappter along: soul, agents, skills and the guid of their memory.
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
### Fixed
- `undo` of a `carry restore` puts soul, memory, agents and cards back (it used to say so and change nothing), and moves
  a RAR that came with the bundle aside. One undo now serves `deck use`, `summon` and `carry restore`; a file that changed
  since is copied to `undone/` first and listed in `changed_since`. A file that can't be read, or a RAR folder
  nobody points to, is left alone. An older change waits for the newer one on the same files. What can't be undone says so
  (exit 1), and what an older version didn't note makes it `partly`.
- A Brainstem answering `/health` with `status: "unauthenticated"` (running, no GitHub token yet) counts as healthy and
  not signed in (exit 3), instead of not answering.
- `deck use`, `summon`, the wrapper and carry use the Brainstem's own `AGENTS_PATH` (kernel `.env`, that line only).
- `deck use` loads only cards that wear a `__card__` and follow RAPP; the rest come back in `skipped`. A deck with
  nothing runnable changes nothing (exit 1).
- `doctor` checks that your RAR folder is its own git repo and names any repo above it; `summon` commits only into
  your RAR's own repo, never an ancestor repo.

## 0.1.0
- First public cut: filing, orphans, log/undo, needs, Brainstem steward, connect/disconnect, MCP, contracts, parity with the Python reference.
