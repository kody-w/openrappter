### Fixed

- **A test that fails on `main` too excuses a change only when it fails there in the same way.** `main` can be out of time on a busy machine, in a test that the change really breaks: that no longer lets the change through. A test whose failing is the fault to mend is never excused.
