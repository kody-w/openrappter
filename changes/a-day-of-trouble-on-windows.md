### Added

- The nightly day of trouble runs on Windows too: a throwaway copy is killed in the middle of an answer, loses its model and has its update cut off, and has to come back by itself.

### Fixed

- On Windows an update that was cut short no longer makes the next one fail with "EBUSY". The build it had started goes on for a while and holds its folder; the next update waits for it, three minutes at most.
