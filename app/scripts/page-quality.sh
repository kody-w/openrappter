#!/usr/bin/env bash
# The pages a real model makes for the card, scored. A copy of the creature's own kernel (the person's signed-in
# Brainstem files, read only) runs on its own port with only ShowPage beside the base agent; everyday asks go through
# /chat worded as OpenRappter words them; each page is checked statically, then shown in the real card (its own home,
# no keyboard or pointer taken) for script errors and width. Prints SCORE got/total.
#   KERNEL (default ~/.openrappter/kernel), PORT (18912), OUT (/tmp/openrappter-page-quality)
set -u
cd "$(dirname "$0")/.."
KERNEL=${KERNEL:-$HOME/.openrappter/kernel}
PORT=${PORT:-18912}
OUT=${OUT:-/tmp/openrappter-page-quality}
BIN=${BIN:-target/release/openrappter}
[ -d /Library/Developer/CommandLineTools ] && export DEVELOPER_DIR=/Library/Developer/CommandLineTools
PY=$(ls -d "$KERNEL"/env-*/bin/python 2>/dev/null | grep -v incomplete | head -1)
[ -x "$PY" ] || { echo "no kernel Python under $KERNEL"; exit 2; }
rm -rf "$OUT"; mkdir -p "$OUT/agents" "$OUT/pages" "$OUT/home//.openrappter"
cp "$KERNEL/src/rapp_brainstem/agents/basic_agent.py" agents/show_page_agent.py "$OUT/agents/"
(cd "$KERNEL/src/rapp_brainstem" && PORT=$PORT AGENTS_PATH="$OUT/agents" exec "$PY" brainstem.py > "$OUT/brainstem.log" 2>&1) & MIND=$!
trap 'kill $MIND 2>/dev/null' EXIT
for _ in $(seq 1 40); do curl -s -m 2 "localhost:$PORT/health" | grep -q ShowPage && break; sleep 0.5; done
cat > "$OUT/asks.json" <<'EOF'
["Show me a 10 second countdown timer I can start and reset",
 "Chart my focus time this week: Mon 3h, Tue 5h, Wed 2h, Thu 6h, Fri 4h",
 "Make a packing checklist for a 3 day trip that I can tick off",
 "Give me a tip calculator to split a bill between friends",
 "Show this month's moon phases as a picture",
 "A small form to log glasses of water with a running total for today"]
EOF
python3 scripts/page_quality.py ask "$PORT" "$OUT/pages" "$OUT/asks.json"

# Each page in the real card: script errors and width come back through the shell (no keyboard or pointer taken).
export HOME="$OUT/home" OPENRAPPTER_MIND="http://127.0.0.1:1" OPENRAPPTER_PERMS_FAKE="mic,screen,ax" OPENRAPPTER_PAGE_PROOF=1 OPENRAPPTER_CHECK=1 OPENRAPPTER_KEEP_CARD=1 OPENRAPPTER_WINDOW_IDS=1
printf 'opened\n' > "$HOME/.openrappter/opened"
for f in "$OUT"/pages/*.html; do
  n=$(basename "$f" .html)
  "$BIN" --show "$f" > /dev/null
  "$BIN" > "$OUT/pages/$n.log" 2>&1 & APP=$!
  for _ in $(seq 1 30); do grep -q '^page: height' "$OUT/pages/$n.log" && break; sleep 0.25; done
  sleep 2
  id=$(grep '^windows:' "$OUT/pages/$n.log" | tail -1 | sed -n 's/.* panel=\([0-9]*\) shown=true.*/\1/p')
  [ -n "$id" ] && [ "$id" != 0 ] && screencapture -x -o -l"$id" "$OUT/pages/$n.png"
  kill $APP 2>/dev/null; wait $APP 2>/dev/null
done
python3 scripts/page_quality.py score "$OUT/pages"
