#!/bin/bash
# OpenRappter Pack beta, one line:
#   curl -fsSL https://raw.githubusercontent.com/kody-w/openrappter/main/packaging/install.sh | bash
#
# Puts "OpenRappter Pack.app" in ~/Applications (no admin password), checks its signature, and opens it.
#   PACK_DMG=<file>       install from a .dmg you already have instead of downloading
#   PACK_DMG_URL=<url>    where to download it (default: the newest release's OpenRappter-Pack.dmg)
#   PACK_SHA256=<hex>     refuse the .dmg unless it has this checksum
#   PACK_APPS=<folder>    where to put the app (default ~/Applications; /Applications needs sudo)
#   PACK_OPEN=0           don't open it afterwards
set -euo pipefail
NAME="OpenRappter Pack"
URL=${PACK_DMG_URL:-https://github.com/kody-w/openrappter/releases/latest/download/OpenRappter-Pack.dmg}
APPS=${PACK_APPS:-$HOME/Applications}
[ "$(uname -s)" = Darwin ] || { echo "OpenRappter Pack's installer is for macOS." >&2; exit 1; }
W="$HOME/.openrappter/pack/install-work"; rm -rf "$W"; mkdir -p "$W" "$APPS"
trap '[ -d "$W/mnt" ] && hdiutil detach -quiet "$W/mnt" 2>/dev/null; rm -rf "$W"' EXIT
DMG=${PACK_DMG:-}
if [ -z "$DMG" ]; then echo "Downloading $NAME..."; curl -fL --progress-bar -o "$W/pack.dmg" "$URL"; DMG="$W/pack.dmg"; fi
if [ -n "${PACK_SHA256:-}" ]; then
  [ "$(shasum -a 256 "$DMG" | cut -d' ' -f1)" = "$PACK_SHA256" ] || { echo "Checksum mismatch; not installing." >&2; exit 1; }
fi
mkdir -p "$W/mnt"; hdiutil attach -quiet -nobrowse -readonly -mountpoint "$W/mnt" "$DMG"
[ -d "$W/mnt/$NAME.app" ] || { echo "No $NAME.app in that .dmg." >&2; exit 1; }
codesign --verify --deep --strict "$W/mnt/$NAME.app" || { echo "The app's signature does not check out; not installing." >&2; exit 1; }
rm -rf "$APPS/$NAME.app"; ditto "$W/mnt/$NAME.app" "$APPS/$NAME.app"
hdiutil detach -quiet "$W/mnt"; rmdir "$W/mnt"
# A notarized download opens normally. A beta that isn't notarized yet would be blocked as "downloaded from the
# internet"; only then, and only for this app, the quarantine mark is removed.
if ! spctl -a -t exec "$APPS/$NAME.app" 2>/dev/null; then xattr -dr com.apple.quarantine "$APPS/$NAME.app" 2>/dev/null || true; fi
echo "Installed: $APPS/$NAME.app"
[ "${PACK_OPEN:-1}" = 1 ] && open "$APPS/$NAME.app"
echo "To remove it: curl -fsSL https://raw.githubusercontent.com/kody-w/openrappter/main/packaging/uninstall.sh | bash"
