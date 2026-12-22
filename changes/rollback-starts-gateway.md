### Fixed

- **An update that takes the gateway down no longer leaves it down.** The build before was put back on disk, but the gateway was not started again where no service does that (Windows, or a copy without autostart), so the machine was out of reach until somebody was there.
