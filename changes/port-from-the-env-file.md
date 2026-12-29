### Fixed
- `OPENRAPPTER_PORT` in `~/.openrappter/.env` holds for every command. Only the gateway read it there: `gateway start` waited at the usual port and gave up, and `doctor` and the updates looked at the wrong one.
