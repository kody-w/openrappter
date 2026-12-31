#!/bin/sh
# Night shift proof on a throwaway folder: tidy, then Undo, and check the folder is byte-for-byte what it was.
# Usage: scripts/proof-tidy.sh <run-name> <how-many-files>   (never touches a real folder)
set -e
BIN="$(cd "$(dirname "$0")/.." && pwd)/target/release/openrappter"
RUN="${TMPDIR:-/tmp}/openrappter-proof-tidy/$1"; N="${2:-12}"
rm -rf "$RUN"; mkdir -p "$RUN/home//needs" "$RUN/folder"
F="$RUN/folder"
exts="pdf docx png jpg mov mp3 zip dmg csv pptx py txt heic md json wav"
i=0
for e in $exts; do
  i=$((i+1)); [ $i -gt "$N" ] && break
  head -c $((i * 997)) /dev/urandom > "$F/file-$i.$e"
  touch -t "2026$(printf %02d $(( (i % 3) + 9 )))1510${i}0" "$F/file-$i.$e" 2>/dev/null || true
done
printf 'same name twice\n' > "$F/notes.txt"; touch -t 202610010900 "$F/notes.txt"
mkdir -p "$F/a folder already there"; printf 'leave me\n' > "$F/a folder already there/inner.txt"
printf 'hidden\n' > "$F/.hidden"; printf 'half\n' > "$F/still-coming.crdownload"
listing() { (cd "$F" && find . -type f -o -type d | LC_ALL=C sort | while read -r p; do if [ -f "$p" ]; then echo "$(shasum -a 256 "$p" | cut -c1-64) $p"; else echo "dir $p"; fi; done); }
listing > "$RUN/before.txt"
OPENRAPPTER_TIDY_MIN_AGE=0 "$BIN" --box "$RUN/home//needs" --night-shift now --folder "$F" | tee "$RUN/tidy.txt"
listing > "$RUN/tidied.txt"
CARD=$(ls "$RUN/home//needs"/night-shift-*.json)
UNDO=$(python3 -c "import json,sys; print([o['action'] for o in json.load(open(sys.argv[1]))['opts'] if o['label']=='Undo'][0])" "$CARD")
"$BIN" --box "$RUN/home//needs" --card "$UNDO" | tee "$RUN/undo.txt"
listing > "$RUN/after.txt"
echo "card: $(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['title'])" "$CARD")"
echo "before: $(wc -l < "$RUN/before.txt") entries, tidied: $(wc -l < "$RUN/tidied.txt"), after undo: $(wc -l < "$RUN/after.txt")"
echo "before hash $(shasum -a 256 < "$RUN/before.txt" | cut -c1-16) after hash $(shasum -a 256 < "$RUN/after.txt" | cut -c1-16)"
if cmp -s "$RUN/before.txt" "$RUN/after.txt" && ! cmp -s "$RUN/before.txt" "$RUN/tidied.txt"; then echo "IDENTICAL after undo: PASS"; else echo "FAIL"; diff "$RUN/before.txt" "$RUN/after.txt"; exit 1; fi
