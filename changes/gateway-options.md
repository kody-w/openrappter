### Fixed
- `gateway start --port` is refused. It ignored the port and said the gateway was ready. The same goes for `--token` and `--bind` after `start`, `stop`, `restart` and `autostart`: only `openrappter gateway` itself has them.
- `openrappter gateway --bind 127.0.0.1` with a token listened on every address. Now it means this computer only, as `loopback` does, and `0.0.0.0` means `all`. Any other word is refused; with a token it opened the gateway to the whole network.
- A port that is no number is named before anything starts.
