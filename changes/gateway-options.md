### Fixed
- `gateway start --port` is refused. It ignored the port and said the gateway was ready. The same goes for `--token` and `--bind` after `start`, `stop`, `restart` and `autostart`: only `openrappter gateway` itself has them.
- A port that is no number, or a `--bind` other than `loopback` and `all`, is named before anything starts.
