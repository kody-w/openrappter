### Fixed

- **The stable channel follows this program.** The app has its releases (4.x) in the same repository, and `raptr update` on the `stable` channel took the newest of those for its own next version. It now takes only releases that are part of `main`. A copy already on `stable` gets there by updating once on the `main` channel.
- **A release no longer takes "Latest" from the app.** Its download links lead there. The release page says what is new in plain words instead of listing every commit, and a tag that differs from the version in the packages makes neither a release page nor an npm package.
