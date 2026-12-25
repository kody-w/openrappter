### Fixed
- When the builder was killed at the very moment it started a program, that program could run on with nobody to end it. A program now begins only once its watchdog knows about it.
