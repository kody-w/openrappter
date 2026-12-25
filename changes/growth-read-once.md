### Fixed

- **A resting gateway no longer reads every step of growth again each minute.** With the builder on and steps of growth allowed, it could start one git for each file in `growth/`, one after the other, and answered nobody meanwhile. On a busy machine that can take over a second. Now the files are read once, and again only when a commit changes them.
