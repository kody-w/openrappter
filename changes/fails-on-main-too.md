### Fixed

- **The builder no longer blames a change for a test that fails on `main` too.** A TypeScript test that fails, and fails again alone, is
  now run on a `main` without the change. When it fails there as well, the writer is not sent after it, and the pull request says so.
