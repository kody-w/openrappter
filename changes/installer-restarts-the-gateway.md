### Fixed

- After an upgrade with `install.sh`, a gateway that was running went on with the old version: the installer looked for a file that nothing writes. It is now restarted, and when a lease or an open question holds it, the installer says so.
