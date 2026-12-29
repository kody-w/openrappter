### Fixed
- `openrappter tools run` and `tools show` take `--json`, which an AI adds out of habit. The answer was JSON all along.
- Every mistake at `openrappter tools` is told in JSON too, with exit code 2 (`tools list` and `tools show` gave 1), and a mistyped tool gets a suggestion.
