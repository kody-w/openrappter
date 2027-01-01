#!/bin/bash
# Build OpenRappter.app (the same folder and bundle id as before) and its .dmg from a universal binary.
#   BIN=<path to universal openrappter>  VERSION=X.Y.Z  [CODESIGN_IDENTITY="Developer ID Application: ..."]  [NOTARY_PROFILE=<notarytool keychain profile>]
# Without an identity it is signed ad hoc (fine on the machine that built it, blocked elsewhere). [KEEPER_BIN=<rar-keeper>]
set -euo pipefail
BIN=${BIN:?set BIN to the universal openrappter binary}; VERSION=${VERSION:?set VERSION}
OUT=${OUT:-dist}; APP="$OUT/OpenRappter.app"; DMG="$OUT/OpenRappter-$VERSION.dmg"
rm -rf "$APP" "$DMG"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/openrappter"; cp assets/icon/OpenRappterPack.icns "$APP/Contents/Resources/"; chmod +x "$APP/Contents/MacOS/openrappter"
# The packs and the front desk (`openrappter "plan my week from todo.md"`): only what git tracks under packs/.
git ls-files -z packs | xargs -0 -I{} rsync -R "{}" "$APP/Contents/Resources/"
find "$APP/Contents/Resources/packs" -name __pycache__ -prune -exec rm -rf {} +
# One brain (docs/adr/0001): the app carries no kernel copy of its own. It thinks through the person's Brainstem, which
# RarKeeper ensures. With KEEPER_BIN set (the pinned rar-keeper from bundle.lock), the keeper rides inside the app.
if [ -n "${KEEPER_BIN:-}" ]; then cp "$KEEPER_BIN" "$APP/Contents/Resources/rar-keeper"; chmod +x "$APP/Contents/Resources/rar-keeper"; fi
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>OpenRappter</string>
  <key>CFBundleDisplayName</key><string>OpenRappter</string>
  <key>CFBundleIconFile</key><string>OpenRappterPack</string>
  <key>CFBundleIdentifier</key><string>com.airaptr.openrappter</string>
  <key>CFBundleExecutable</key><string>openrappter</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>So you can hold a key and talk to it.</string>
  <key>NSSpeechRecognitionUsageDescription</key><string>So it can turn what you say into words, on this Mac.</string>
  <key>NSCalendarsFullAccessUsageDescription</key><string>So it can tell you what is on your week, when you ask. It only reads.</string>
  <key>NSCalendarsUsageDescription</key><string>So it can tell you what is on your week, when you ask. It only reads.</string>
  <key>NSRemindersFullAccessUsageDescription</key><string>So a reminder can ring on your iPhone too, when you ask for that.</string>
  <key>NSRemindersUsageDescription</key><string>So a reminder can ring on your iPhone too, when you ask for that.</string>
  <key>NSLocalNetworkUsageDescription</key><string>So your own computers can work together, when you ask for it.</string>
  <key>NSBonjourServices</key><array><string>_openrappter._tcp</string></array>
</dict></plist>
PLIST
ID="${CODESIGN_IDENTITY:-}"
# Every program inside is signed first (inside out), as Apple requires.
SIGN=(--force --sign "${ID:--}"); [ -n "$ID" ] && SIGN+=(--options runtime --timestamp)
if [ -f "$APP/Contents/Resources/rar-keeper" ]; then codesign "${SIGN[@]}" "$APP/Contents/Resources/rar-keeper"; fi
# The app itself: hardened runtime blocks the microphone and the calendars unless asked for here (without it macOS never even asks).
APPENT=$(mktemp); cat > "$APPENT" <<'X'
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>com.apple.security.device.audio-input</key><true/><key>com.apple.security.personal-information.calendars</key><true/></dict></plist>
X
codesign "${SIGN[@]}" --entitlements "$APPENT" "$APP"; rm -f "$APPENT"
codesign --verify --deep --strict "$APP"
STAGE=$(mktemp -d); cp -R "$APP" "$STAGE/"; ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "OpenRappter" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null; rm -rf "$STAGE"
if [ -n "$ID" ]; then codesign --force --timestamp --sign "$ID" "$DMG"; fi
if [ -n "${NOTARY_PROFILE:-}" ]; then
  xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG"
  # Fail the build unless Gatekeeper itself accepts it as notarized.
  spctl -a -t open --context context:primary-signature -vv "$DMG" 2>&1 | grep -q "source=Notarized Developer ID" || { echo "Gatekeeper did not accept $DMG as notarized" >&2; exit 1; }
fi
echo "$DMG"
