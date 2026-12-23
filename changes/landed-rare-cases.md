### Fixed

- When the builder looks whether the change of a closed pull request is on `main`: a failure of git, such as a full disk, is no longer taken for a no but looked at again, a line that the fix took out and `main` still has in other words is no longer overlooked, and a look that was killed leaves no folder behind.
