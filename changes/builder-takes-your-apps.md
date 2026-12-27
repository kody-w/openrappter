### Added

- **The builder can improve your other apps.** `openrappter app add <folder>` names one, and `openrappter app turn <name>` has a newer model make one change with a test. It stays only when the new test fails on the old version, every old test still passes and a second assistant has no objection, and then waits on a branch `ouroboros` until you run `openrappter app take`. `openrappter app back` undoes that. With `openrappter builder on --apps` turns also start by themselves, after OpenRappter's own faults. See [docs/apps.md](docs/apps.md).
- **An app of yours can use OpenRappter** with one file, `sdk/openrappter.py` or `sdk/openrappter.mjs`: `ask` it something, put a `card` to the owner, or write down a `fault` for the builder. Where there is no OpenRappter the app goes on without it.

### Changed

- The plugin system that nothing ever loaded is gone, and the site no longer describes it. A config with a `plugins` key still loads.
