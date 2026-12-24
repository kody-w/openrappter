#!/bin/bash
# OpenRappter for a Mac, one line:
#   curl -fsSL https://kody-w.github.io/openrappter/app.sh | bash
#
# Puts OpenRappter.app in /Applications, or in ~/Applications when it may not write there, and opens it. An app that is
# there already is kept beside it as "OpenRappter before.app".
#   APP_DMG=<file>     install from a .dmg you already have instead of downloading
#   APP_SHA256=<hex>   refuse the .dmg unless it has this checksum (default: the one published with the release)
#   APP_DIR=<folder>   where to put the app
#   APP_OPEN=0         don't open it afterwards
set -euo pipefail
URL=https://github.com/kody-w/openrappter/releases/latest/download/OpenRappter-mac.dmg
[ "$(uname -s)" = Darwin ] || { echo "This installs the Mac app. For Windows see https://kody-w.github.io/openrappter/" >&2; exit 1; }
DIR=${APP_DIR:-/Applications}; [ -w "$DIR" ] || [ -n "${APP_DIR:-}" ] || DIR=$HOME/Applications
W=$(mktemp -d); trap 'hdiutil detach -quiet "$W/mnt" 2>/dev/null || true; rm -rf "$W"' EXIT
DMG=${APP_DMG:-}; SUM=${APP_SHA256:-}
if [ -z "$DMG" ]; then
  echo "Downloading OpenRappter..."; DMG="$W/app.dmg"; curl -fL --progress-bar -o "$DMG" "$URL"
  [ -n "$SUM" ] || SUM=$(curl -fsSL "$URL.sha256" | cut -d' ' -f1)
fi
if [ -n "$SUM" ] && [ "$(shasum -a 256 "$DMG" | cut -d' ' -f1)" != "$SUM" ]; then echo "The download is not the published file; nothing was installed." >&2; exit 1; fi
mkdir -p "$W/mnt" "$DIR"; hdiutil attach -quiet -nobrowse -readonly -mountpoint "$W/mnt" "$DMG"
codesign --verify --deep --strict "$W/mnt/OpenRappter.app" || { echo "The app is damaged; nothing was installed." >&2; exit 1; }
ditto "$W/mnt/OpenRappter.app" "$DIR/.OpenRappter.new.app"
if [ -d "$DIR/OpenRappter.app" ]; then
  if /usr/bin/pgrep -f "^$DIR/OpenRappter.app/Contents/MacOS/openrappter" >/dev/null; then
    rm -rf "$DIR/.OpenRappter.new.app"; echo "OpenRappter is open. Quit it from the dinosaur's menu, then run this again." >&2; exit 1; fi
  rm -rf "$DIR/OpenRappter before.app"; mv "$DIR/OpenRappter.app" "$DIR/OpenRappter before.app"; echo "The one you had is kept as: $DIR/OpenRappter before.app"
fi
mv "$DIR/.OpenRappter.new.app" "$DIR/OpenRappter.app"
echo "Installed: $DIR/OpenRappter.app"
[ "${APP_OPEN:-1}" = 1 ] && open "$DIR/OpenRappter.app"
echo "To remove it: '$DIR/OpenRappter.app/Contents/MacOS/openrappter' --uninstall"
