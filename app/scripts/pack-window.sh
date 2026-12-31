#!/bin/bash
# The window as `raptr window` fetches it: one archive and its checksum, for the computer this runs on (Mac or Windows).
#   scripts/pack-window.sh <folder to put them in>
# On a Mac the app is signed by CODESIGN_IDENTITY, or by itself. That is enough here: the checksum says that it is what was
# published. The download on the web page has to be notarized as well (scripts/release-mac.sh).
set -euo pipefail
OUT=$(mkdir -p "$1" && cd "$1" && pwd); cd "$(dirname "$0")/.."
V=$(sed -n 's/^version = "\(.*\)"$/\1/p' Cargo.toml | head -1)
sum() { (cd "$OUT" && { sha256sum "$1" 2>/dev/null || shasum -a 256 "$1"; } > "$1.sha256" && cat "$1.sha256"); }
case "$(uname -s)" in
Darwin)
  for t in aarch64-apple-darwin x86_64-apple-darwin; do
    rustup target add $t >/dev/null 2>&1
    cargo build --locked --release --bin openrappter --target $t
  done
  W=$(mktemp -d)
  lipo -create -output "$W/openrappter" target/{aarch64,x86_64}-apple-darwin/release/openrappter
  BIN="$W/openrappter" VERSION="$V" OUT="$W/dist" bash scripts/build-mac-app.sh
  # Without the extra files that a Mac's tar adds for its own marks: they would break the signature.
  COPYFILE_DISABLE=1 tar -czf "$OUT/openrappter-window-mac.tar.gz" -C "$W/dist" OpenRappter.app
  sum openrappter-window-mac.tar.gz
  # What the 4.x terminal program on a Mac updates itself with.
  tar -czf "$OUT/openrappter-mac-universal.tar.gz" -C "$W" openrappter
  sum openrappter-mac-universal.tar.gz ;;
MINGW*|MSYS*)
  cargo build --locked --release --bin openrappter
  rm -f "$OUT/openrappter-windows-x64.zip"
  (cd target/release && 7z a "$(cygpath -w "$OUT")\\openrappter-windows-x64.zip" openrappter.exe >/dev/null)
  sum openrappter-windows-x64.zip ;;
*) echo "On Linux the window is the gateway's page: nothing to pack." >&2; exit 1 ;;
esac
