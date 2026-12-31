#!/bin/sh
# How much one `--add <link>` downloads. Usage: scripts/measure-fetch.sh <link>
BIN="$(cd "$(dirname "$0")/.." && pwd)/target/release/openrappter"
H="${TMPDIR:-/tmp}/openrappter-measure/$(date +%s)"; mkdir -p "$H/needs"
start=$(date +%s)
env -u OPENRAPPTER_MIND "$BIN" --box "$H/needs" --add "$1"; echo "exit $?"
echo "seconds: $(( $(date +%s) - start ))"
echo "downloaded (git objects): $(du -sk "$H/skills/.incoming" | cut -f1) KB"
