### Fixed

- **The builder keeps its own reader's objection beside an outside read.** When somebody hands it a reading of its draft, writer and reader now get both. "Objected without saying why" no longer costs a try, since it gives the writer nothing to do.

- **A repair that settles a conflict and answers a reader at once can succeed.** It was not allowed to add a test to a file main has as well, so the first one asked for that ran out of its rounds. It may now. Main's own lines there stay as they are, but for three at most that an outside read can ask to change, and the reader is shown each line that is new or has moved.

### Changed

- **The builder repairs a fix before a step of growth.** A step is known by its id too, so one that an older build has written down still does not count against the limit of open pull requests.
