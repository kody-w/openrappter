# A builder on a Mac builds and tests the Mac app when a change touches it

## Why
The builder runs lint, build and tests for TypeScript, Python and the installer. For `macos/` it runs nothing and says so ("no local check
covers these files"), so a fault in the Mac app is mended blind and shows only on GitHub, on one of the few Macs there.

## Done when
- When a change touches `macos/`, a builder on macOS that has Swift builds `OpenRappterBar` and runs `RunTests` in its own clone, with a
  limit of time, and a failure goes back to the writer like any other. A test shows both with a stand-in for `swift`.
- On Linux, or without Swift, it says that the app was not built, in the pull request too, as today. A test shows it.
- `docs/builder.md` names it among the checks.

## Leave alone
- The app is never started, installed or signed on the owner's Mac by this: it is built and tested in the builder's clone only.
- What the builder may merge. The Mac check on GitHub is still needed.
