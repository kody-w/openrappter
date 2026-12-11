#!/bin/bash
# Build "OpenRappter Pack.app" (the Pack window with the starter-pack picker) and OpenRappter-Pack-<version>.dmg.
#
#   packaging/build-pack-app.sh                    ad-hoc signed, this Mac's chip, into dist/
#
# Owner inputs (environment; nothing secret is kept in the repo):
#   CODESIGN_IDENTITY  "Developer ID Application: <name> (<team>)" from your keychain. Unset = ad-hoc (runs only on
#                      the Mac that built it; Gatekeeper blocks it elsewhere).
#   NOTARY_PROFILE     a notarytool keychain profile, made once with
#                      xcrun notarytool store-credentials <profile> --apple-id <id> --team-id <team>
#                      Unset = not notarized.
#   UNIVERSAL=1        build arm64 + x86_64 and join them (needs both Rust targets installed).
#   OUT                where to put the app and .dmg (default dist/; point it at an external drive if you have one).
#   PYTHON_BUNDLE      a standalone CPython folder (bin/python3 inside) to ship as the packs' Python. Unset = the
#                      packs use python3 from the Mac (Xcode Command Line Tools); see docs/PACK-MAC-BETA.md.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=${VERSION:-$(sed -nE 's/^version = "([^"]+)"/\1/p' Cargo.toml | head -1)}
OUT=${OUT:-dist}; NAME="OpenRappter Pack"; APP="$OUT/$NAME.app"; DMG="$OUT/OpenRappter-Pack-$VERSION.dmg"
WORK="$OUT/.work"; rm -rf "$APP" "$DMG" "$WORK"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$WORK"
export PATH="$HOME/.cargo/bin:$PATH"
if [ "${UNIVERSAL:-0}" = 1 ]; then
  for t in aarch64-apple-darwin x86_64-apple-darwin; do cargo build -q --release --bin openrappter-pack --target "$t"; done
  lipo -create -output "$APP/Contents/MacOS/openrappter-pack" target/{aarch64,x86_64}-apple-darwin/release/openrappter-pack
else
  cargo build -q --release --bin openrappter-pack; cp target/release/openrappter-pack "$APP/Contents/MacOS/"
fi
cp assets/icon/OpenRappterPack.icns "$APP/Contents/Resources/"
# Only what git tracks under packs/ (no scratch files, caches or local notes).
git ls-files -z packs | xargs -0 -I{} rsync -R "{}" "$APP/Contents/Resources/"
if [ -n "${PYTHON_BUNDLE:-}" ]; then
  mkdir -p "$APP/Contents/Resources/kernel/bundle-$(uname -m)"; cp -R "$PYTHON_BUNDLE" "$APP/Contents/Resources/kernel/bundle-$(uname -m)/python"
fi
find "$APP" -name __pycache__ -prune -exec rm -rf {} +
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>$NAME</string>
  <key>CFBundleDisplayName</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>${BUNDLE_ID:-com.airaptr.openrappter.pack}</string>
  <key>CFBundleExecutable</key><string>openrappter-pack</string>
  <key>CFBundleIconFile</key><string>OpenRappterPack</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
ID="${CODESIGN_IDENTITY:-}"
SIGN=(--force --sign "${ID:--}"); [ -n "$ID" ] && SIGN+=(--options runtime --timestamp)
# Inside out: any bundled Python's programs and libraries first, then the app.
if [ -d "$APP/Contents/Resources/kernel" ]; then
  cat > "$WORK/py.entitlements" <<'X'
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/><key>com.apple.security.cs.disable-library-validation</key><true/></dict></plist>
X
  find "$APP/Contents/Resources/kernel" -type f \( -name '*.so' -o -name '*.dylib' \) -print0 | xargs -0 -n 50 codesign "${SIGN[@]}"
  find "$APP/Contents/Resources/kernel" -type f -perm -u+x -print0 | while IFS= read -r -d '' f; do
    file -b "$f" | grep -q Mach-O && codesign "${SIGN[@]}" --entitlements "$WORK/py.entitlements" "$f"; done
fi
codesign "${SIGN[@]}" "$APP"
codesign --verify --deep --strict "$APP"
mkdir -p "$WORK/stage"; cp -R "$APP" "$WORK/stage/"; ln -s /Applications "$WORK/stage/Applications"
hdiutil create -quiet -volname "$NAME" -srcfolder "$WORK/stage" -ov -format UDZO "$DMG"
[ -n "$ID" ] && codesign --force --timestamp --sign "$ID" "$DMG"
if [ -n "${NOTARY_PROFILE:-}" ]; then
  [ -n "$ID" ] || { echo "NOTARY_PROFILE needs CODESIGN_IDENTITY (Apple only notarizes Developer ID builds)" >&2; exit 1; }
  xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG"
  spctl -a -t open --context context:primary-signature -vv "$DMG" 2>&1 | grep -q "source=Notarized Developer ID" \
    || { echo "Gatekeeper did not accept $DMG as notarized" >&2; exit 1; }
fi
rm -rf "$WORK"
shasum -a 256 "$DMG" | tee "$DMG.sha256"
echo "$DMG"
