### Fixed

- **On Windows OpenRappter finds the sign-in of GitHub's `gh` too,** when it has none of its own. It asked for it with a command that no Windows shell can run, so it always looked as if `gh` were not signed in. On a Mac and on Linux nothing changes.
