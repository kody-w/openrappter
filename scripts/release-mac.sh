#!/bin/bash
# Mac release in one step, after the tag's CI release has published openrappter-mac-universal.tar.gz:
#   scripts/release-mac.sh X.Y.Z [notary profile, default brainstem-notary]
# Downloads that universal binary, builds the app and .dmg (signed with the first Developer ID in the keychain,
# microphone entitlement, own Python bundles from kernel/bundle-*), notarizes and staples it, refuses it if
# Gatekeeper doesn't accept it or any private file is inside (PRIVATE_REPOS="path path"), uploads it to the
# release, downloads it back and checks it is the same file.
set -euo pipefail
V=${1:?version}; PROFILE=${2:-brainstem-notary}; R=kody-w/openrappter
HERE=$(cd "$(dirname "$0")/.." && pwd); W=$(mktemp -d)
gh release download "v$V" -R "$R" -p 'openrappter-mac-universal.tar.gz' -D "$W"
tar xzf "$W/openrappter-mac-universal.tar.gz" -C "$W"; BIN=$(find "$W" -name openrappter -type f | head -1)
"$BIN" --version | grep -q "$V" || { echo "the downloaded binary isn't $V" >&2; exit 1; }
ID=$(security find-identity -v -p codesigning | sed -nE 's/.*"(Developer ID Application:[^"]*)".*/\1/p' | head -1)
[ -n "$ID" ] || { echo "no Developer ID in the keychain" >&2; exit 1; }
(cd "$HERE" && BIN="$BIN" VERSION="$V" OUT="$W/dist" CODESIGN_IDENTITY="$ID" NOTARY_PROFILE="$PROFILE" bash scripts/build-mac-app.sh)
DMG="$W/dist/OpenRappter-$V.dmg"
if [ -n "${PRIVATE_REPOS:-}" ]; then
  M="$W/mnt"; mkdir -p "$M"; hdiutil attach -quiet -nobrowse -readonly -mountpoint "$M" "$DMG"
  for p in $PRIVATE_REPOS; do git -C "$p" ls-files -z | (cd "$p" && xargs -0 shasum -a 256); done | awk 'length($2)>0{print $1}' | sort -u > "$W/priv"
  find "$M" -type f -print0 | xargs -0 shasum -a 256 | awk '{print $1}' | sort -u > "$W/pub"; hdiutil detach -quiet "$M"
  N=$(comm -12 "$W/priv" "$W/pub" | grep -vc '^e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855$' || true)
  [ "$N" = 0 ] || { echo "$N private files are inside the .dmg; not uploading" >&2; exit 1; }
  echo "No private files in the .dmg."
fi
gh release upload "v$V" -R "$R" "$DMG" --clobber
mkdir -p "$W/back"; gh release download "v$V" -R "$R" -p "OpenRappter-$V.dmg" -D "$W/back"
cmp -s "$DMG" "$W/back/OpenRappter-$V.dmg" || { echo "The uploaded .dmg differs from the one built here." >&2; exit 1; }
# The same file under a name that never changes, so the site's Mac button always gets the newest notarized app.
cp "$DMG" "$W/dist/OpenRappter-mac.dmg"; gh release upload "v$V" -R "$R" "$W/dist/OpenRappter-mac.dmg" --clobber
gh release download "v$V" -R "$R" -p "OpenRappter-mac.dmg" -D "$W/back" --clobber
cmp -s "$DMG" "$W/back/OpenRappter-mac.dmg" && echo "Released and checked: https://github.com/$R/releases/tag/v$V"
