### Fixed

- Esc in the terminal also stops an agent file that is still working, and all it started.

### Added

- Helpers: several of them look into different questions at the same time and bring their answers back. They read and search, and can change nothing. It is one agent file, `organs/helpers/helpers_agent.py`: put it into `~/.openrappter/agents/` and take it out again as you like.
- `raptr -p --look "…"`: one task that may read and search, and cannot change anything.
