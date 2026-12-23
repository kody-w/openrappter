### Changed

- **No change waits for a Mac any more.** The tests on a Mac run once a night on what is on `main`, not at every push and merge; GitHub gives five Macs at a time, and a change could wait an hour for one. When the night fails, nothing but the mend goes in, and the tests are asked for again by themselves. A change to the Mac app or the installer is still tried on a Mac before it goes in.
