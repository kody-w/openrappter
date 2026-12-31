#!/bin/sh
# Skills proof in a throwaway home: add one of each kind, try a tampered RAPP skill, list them.
# Usage: scripts/proof-skills.sh <agent.py> <rapp-skill-folder> <plain-skill-folder> <tampered-rapp-skill-folder>
BIN="$(cd "$(dirname "$0")/.." && pwd)/target/release/openrappter"
P="${TMPDIR:-/tmp}/openrappter-proof-skills"
mkdir -p "$P/home//needs" "$P/bagents"
b() { env -u OPENRAPPTER_MIND "$BIN" --box "$P/home//needs" "$@"; }
printf '{"agents": "%s"}' "$P/bagents" > "$P/home//nightly.json"
b --add "$1"; b --add "$2"; b --add "$3"
echo "-- tampered (its own home, so the good copy does not hide it):"
mkdir -p "$P/home-tampered/needs"
env -u OPENRAPPTER_MIND "$BIN" --box "$P/home-tampered/needs" --add "$4"; echo "exit $?"
ls "$P/home-tampered/skills" | grep -v '^\.' || echo "nothing left in its skills folder"
echo "-- list:"; b --skills
