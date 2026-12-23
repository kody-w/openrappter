### Fixed

- **A copy that cannot update itself is no longer first in line for a new build.** One without a git checkout told the pack that it follows builds, so `openrappter pack` could name it first and the others waited up to a day for it. It now says that it is updated by hand.
