#!/bin/bash
# Make assets/icon/OpenRappterPack.icns from assets/icon/pack.svg (macOS: qlmanage, sips, iconutil).
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=assets/icon/pack.svg; OUT=assets/icon/OpenRappterPack.icns
WORK=target/icon-work; rm -rf "$WORK"; SET="$WORK/pack.iconset"; mkdir -p "$SET"
qlmanage -t -s 1024 -o "$WORK" "$SRC" >/dev/null 2>&1
BIG="$WORK/pack.svg.png"; [ -f "$BIG" ] || { echo "could not draw $SRC" >&2; exit 1; }
for s in 16 32 128 256 512; do
  sips -z $s $s "$BIG" --out "$SET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$BIG" --out "$SET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$SET" -o "$OUT"; cp "$BIG" assets/icon/pack-1024.png; rm -rf "$WORK"
echo "$OUT"
