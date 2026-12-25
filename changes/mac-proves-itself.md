### Added

- **The Mac app is tried on a real Mac every night.** GitHub installs OpenRappter on a Mac that has nothing on it, builds the menu bar app, starts it and checks that its gateway answers. Before, the app was built only when it changed, and never started.

### Fixed

- **The Mac app can start its gateway again.** `openrappter` refused the words the app starts it with (`--daemon --port 18790`), so the app worked only where a gateway was running already. An app that is already installed works again once OpenRappter itself is updated.
