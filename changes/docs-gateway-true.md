### Fixed

- **The documentation says how the gateway really starts and is locked.** The page showed a start command with an option it does not have, a port nothing listens on, and a secret nothing reads: whoever set `GATEWAY_SECRET` had a gateway without a token. It now names `OPENRAPPTER_TOKEN`, port 18790 and commands that work, and a test compares the page with the program.
