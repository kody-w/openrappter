### Fixed

- **A repository that is too big to send no longer breaks every check-in between two machines.** When more than 5 MB was new in it, git was started again at each check-in and the log said only that git had failed. It is now tried once, named in the log, and the rest of the check-in goes on.
