### Fixed

- Keeper: `undo` after `carry restore` now does what it says. It used to answer "Everything is back the way it was" and
  change nothing. The soul, memory and agents that were there come back, and a RAR that came with the bundle is moved aside.
- Keeper: undoing a restore, a deck or a summoned card keeps a copy of any file that changed since, instead of writing over it.
- Keeper: `undo` no longer claims to have undone a restart, a bundle or a Brainstem update. It says what to do instead.
