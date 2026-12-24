### Fixed

- **A gateway run from source no longer holds up the pack.** It never updates itself, but told the pack that it follows builds, so the others could name it first in line and wait for it. It now tells them that it is updated by hand.
