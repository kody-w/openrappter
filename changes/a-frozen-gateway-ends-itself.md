### Fixed

- **A frozen gateway starts again by itself.** A gateway that crashed was started again, but one that was alive and answered nobody stayed that way until somebody came to the machine. Now it ends itself after ten minutes without coming round, is started again like after a crash, and writes down which programs it was waiting for.
