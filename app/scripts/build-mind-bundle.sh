#!/bin/sh
# Builds kernel/bundle: the app's own Python, the pinned Brainstem at its SHA, and the Brainstem's parts.
# After this the app needs nothing installed and no network to start its mind.
# Usage: scripts/build-mind-bundle.sh <python folder> [arm64|x86_64]   (a standalone CPython "install_only" folder: bin/python3 inside)
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd); PY_IN=${1:?python folder}; ARCH=${2:-$(uname -m)}; OUT="$ROOT/kernel/bundle-$ARCH"
SHA=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["sha"])' "$ROOT/kernel/kernel.json")
REPO=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["repo"])' "$ROOT/kernel/kernel.json")
rm -rf "$OUT"; mkdir -p "$OUT"
cp -R "$PY_IN" "$OUT/python"; [ -x "$OUT/python/bin/python3" ] || ln -s "$(ls "$OUT/python/bin" | grep -E '^python3\.[0-9]+$' | head -1)" "$OUT/python/bin/python3"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
git clone -q "$REPO" "$T/k"; git -C "$T/k" checkout -q --detach "$SHA"
[ "$(git -C "$T/k" rev-parse HEAD)" = "$SHA" ] || { echo "kernel pin mismatch" >&2; exit 2; }
mkdir -p "$OUT/src"; git -C "$T/k" archive "$SHA" rapp_brainstem | tar -x -C "$OUT/src"
${PIPARCH:-} "$OUT/python/bin/python3" -m pip install -q --disable-pip-version-check --target "$OUT/site" -r "$OUT/src/rapp_brainstem/requirements.txt"
echo "$SHA" > "$OUT/sha"
echo "bundle: $(du -sh "$OUT" | cut -f1) python $("$OUT/python/bin/python3" -c 'import sys;print(sys.version.split()[0])') kernel $SHA"
