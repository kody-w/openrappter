### Added
- `openrappter status` says whether OpenRappter runs, where, and how to start it.

### Changed
- Every command says in its `--help` what the commands under it do. `absorb`, `hatch`, `lease`, `bench`, `needs` and others listed bare names.
- `openrappter status` says of Telegram that its key is set. It said "Connected", which it had not checked.

### Fixed
- `openrappter bench list` says so when nobody is working on something. It printed nothing.
