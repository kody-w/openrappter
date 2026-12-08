#!/bin/bash
# Build OpenRappter.app and OpenRappter.dmg from a universal binary.
#   BIN=<path to universal openrappter>  VERSION=X.Y.Z  [CODESIGN_IDENTITY="Developer ID Application: ..."]  [NOTARY_PROFILE=<notarytool keychain profile>]
# Without an identity it is signed ad hoc (fine on the machine that built it, blocked elsewhere).
set -euo pipefail
BIN=${BIN:?set BIN to the universal openrappter binary}; VERSION=${VERSION:?set VERSION}
OUT=${OUT:-dist}; APP="$OUT/OpenRappter.app"; DMG="$OUT/OpenRappter-$VERSION.dmg"
rm -rf "$APP" "$DMG"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/openrappter"; chmod +x "$APP/Contents/MacOS/openrappter"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>OpenRappter</string>
  <key>CFBundleDisplayName</key><string>OpenRappter</string>
  <key>CFBundleIdentifier</key><string>com.airaptr.openrappter</string>
  <key>CFBundleExecutable</key><string>openrappter</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>So you can hold a key and talk to it.</string>
</dict></plist>
PLIST
ID="${CODESIGN_IDENTITY:-}"
if [ -n "$ID" ]; then codesign --force --options runtime --timestamp --sign "$ID" "$APP"; else codesign --force --sign - "$APP"; fi
codesign --verify --deep --strict "$APP"
STAGE=$(mktemp -d); cp -R "$APP" "$STAGE/"; ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "OpenRappter" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null; rm -rf "$STAGE"
if [ -n "$ID" ]; then codesign --force --timestamp --sign "$ID" "$DMG"; fi
if [ -n "${NOTARY_PROFILE:-}" ]; then
  xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG"
fi
echo "$DMG"
