### Fixed

- **The documentation says how the gateway really starts and is locked.** The page showed a start command with an option it does not have, a port nothing listens on, and a secret nothing reads: whoever set `GATEWAY_SECRET` had a gateway without a token. It now shows port 18790, commands that work, and `OPENRAPPTER_TOKEN` in `~/.openrappter/.env`, which a gateway that starts at sign-in reads. A test compares the page with the program.
- **`gateway start --port` is refused.** It ignored the port and said the gateway was ready. The same goes for `--token` and `--bind` behind `start`, `stop`, `restart` and `autostart`: only `openrappter gateway` itself has them.
