### Fixed

- **`openrappter doctor` tells how much disk space is left on Windows too.** It asked with `df`, which Windows does not have, and said "Could not check disk space". On every system it now looks at the disk the home folder is on; before, it was the one for temporary files.
