#!/bin/bash
# Build OpenRappter Pack (OpenRappter.app, the same folder and bundle id as before) and its .dmg from a universal binary.
#   BIN=<path to universal openrappter>  VERSION=X.Y.Z  [CODESIGN_IDENTITY="Developer ID Application: ..."]  [NOTARY_PROFILE=<notarytool keychain profile>]
# Without an identity it is signed ad hoc (fine on the machine that built it, blocked elsewhere).
set -euo pipefail
BIN=${BIN:?set BIN to the universal openrappter binary}; VERSION=${VERSION:?set VERSION}
OUT=${OUT:-dist}; APP="$OUT/OpenRappter.app"; DMG="$OUT/OpenRappter-$VERSION.dmg"
rm -rf "$APP" "$DMG"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/openrappter"; cp assets/icon/OpenRappterPack.icns "$APP/Contents/Resources/"; chmod +x "$APP/Contents/MacOS/openrappter"
# The creature's own mind: launcher, pinned kernel and, when built (scripts/build-mind-bundle.sh), its own Python per chip.
mkdir -p "$APP/Contents/Resources/kernel"
cp kernel/kernel.json kernel/run.sh kernel/run-with-system-python.sh "$APP/Contents/Resources/kernel/"
for b in kernel/bundle-*; do [ -d "$b" ] && cp -R "$b" "$APP/Contents/Resources/kernel/"; done
find "$APP/Contents/Resources/kernel" -name __pycache__ -prune -exec rm -rf {} +
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>OpenRappter Pack</string>
  <key>CFBundleDisplayName</key><string>OpenRappter Pack</string>
  <key>CFBundleIconFile</key><string>OpenRappterPack</string>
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
# Every program and library inside is signed first (inside out), as Apple requires; Python gets the two rights it needs.
ENT=$(mktemp); cat > "$ENT" <<'X'
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/><key>com.apple.security.cs.disable-library-validation</key><true/></dict></plist>
X
SIGN=(--force --sign "${ID:--}"); [ -n "$ID" ] && SIGN+=(--options runtime --timestamp)
find "$APP/Contents/Resources/kernel" -type f \( -name '*.so' -o -name '*.dylib' \) -print0 | xargs -0 -n 50 codesign "${SIGN[@]}"
find "$APP/Contents/Resources/kernel" -type f -path '*/python/bin/*' -perm -u+x -print0 | while IFS= read -r -d '' f; do file -b "$f" | grep -q Mach-O && codesign "${SIGN[@]}" --entitlements "$ENT" "$f"; done
# The app itself: hardened runtime blocks the microphone unless asked for here (without it macOS never even asks).
APPENT=$(mktemp); cat > "$APPENT" <<'X'
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>com.apple.security.device.audio-input</key><true/></dict></plist>
X
codesign "${SIGN[@]}" --entitlements "$APPENT" "$APP"; rm -f "$ENT" "$APPENT"
codesign --verify --deep --strict "$APP"
STAGE=$(mktemp -d); cp -R "$APP" "$STAGE/"; ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "OpenRappter Pack" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null; rm -rf "$STAGE"
if [ -n "$ID" ]; then codesign --force --timestamp --sign "$ID" "$DMG"; fi
if [ -n "${NOTARY_PROFILE:-}" ]; then
  xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG"
  # Fail the build unless Gatekeeper itself accepts it as notarized.
  spctl -a -t open --context context:primary-signature -vv "$DMG" 2>&1 | grep -q "source=Notarized Developer ID" || { echo "Gatekeeper did not accept $DMG as notarized" >&2; exit 1; }
fi
echo "$DMG"
