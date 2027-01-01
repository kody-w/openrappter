### Fixed

- `raptr gateway --port 5 stop` no longer stops the usual gateway: a port, an address or a token before `start`, `stop`, `restart`, `status` or `autostart` was taken and forgotten. Now nothing is done, and it says why.
