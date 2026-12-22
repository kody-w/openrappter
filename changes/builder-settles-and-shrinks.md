### Fixed

- **The builder settles a conflict with main.** GitHub runs no checks on a pull request that conflicts, so nothing failed, nothing was repaired, and two of those stopped the builder for good. It now gets the files with git's marks, and the same checks, reader and breaker follow. Twice at most, and not once somebody wrote on it.
- **The builder can make a change smaller.** Told by an outside read that a change is too large, it could not take out tests of its own: a rule meant for the tests on main stopped it. The reader is asked now whether less would do.
