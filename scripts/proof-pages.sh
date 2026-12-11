#!/usr/bin/env bash
# Proof: pages in the card (src/ui_page.rs, ui/shell.html), on the real Mac face, in its own home.
#
# 1. Ask: a fake Brainstem answers with a page in agent_logs. The page speaks MCP Apps, asks one tool through /chat,
#    tries every way out, and reports. Screenshot of the card with the live page.
# 2. --show a rapp-html/1 container (the spec's tidy vector): parts shown by type. Screenshot.
# 3. --show an in-place application that declares sites: the card asks first. Screenshot.
# 4. --show a changed copy: refused whole. Screenshot.
# Pictures and logs go to $OUT (default /tmp/openrappter-pages-proof). The owner's own OpenRappter is never touched.
set -u
cd "$(dirname "$0")/.."
BIN=${BIN:-target/release/openrappter}   # release: debug builds stop on a type check in the existing button code
OUT=${OUT:-/tmp/openrappter-pages-proof}
PORT=${PORT:-18911}
rm -rf "$OUT"; mkdir -p "$OUT/home"
export HOME="$OUT/home" OPENRAPPTER_MIND="http://127.0.0.1:$PORT" OPENRAPPTER_PERMS_FAKE="mic,screen,ax" OPENRAPPTER_PAGE_PROOF=1 OPENRAPPTER_CHECK=1
python3 scripts/proof_pages_mind.py "$PORT" "$OUT/report.json" & MIND=$!
trap 'kill $MIND 2>/dev/null' EXIT
sleep 1

shot() {   # $1 log, $2 picture: the last "panel at" the run printed
  local r; r=$(grep '^panel at' "$1" | tail -1 | sed 's/panel at //')
  [ -n "$r" ] && screencapture -x -R"$r" "$2" && echo "picture: $2"
}

# First run in a new home: press "Open the rappter" once, as a person would.
OPENRAPPTER_PRESS="Open the rappter" OPENRAPPTER_DEMO_EXIT=1 "$BIN" > "$OUT/0.log" 2>&1

echo "== 1. an answer with a live page"
OPENRAPPTER_TYPE="show me a live page" OPENRAPPTER_DEMO_EXIT=1 OPENRAPPTER_DEMO_HOLD=9 "$BIN" > "$OUT/1.log" 2>&1 &
APP=$!; for _ in $(seq 1 60); do grep -q '^page: height' "$OUT/1.log" && break; sleep 0.5; done
sleep 4; shot "$OUT/1.log" "$OUT/1-answer-page.png"; wait $APP
grep -E '^(typed|answered|page:|asked by a page)' "$OUT/1.log" | grep -v 'page: height'
echo "-- what the page reported:"; python3 -c "import json;d=json.load(open('$OUT/report.json'));[print(('ok ' if v['ok'] else 'NO ')+k+': '+v['t']) for k,v in d['results'].items()];print('blocked:',d['blocked'])" 2>/dev/null || echo "NO report"
if grep -q 'SNEAK' "$OUT/1.log" "$OUT/chat.log"; then echo "NO: a message straight from the page reached the app"; else echo "ok: the page's own message to the app was dropped"; fi

echo "== 1b. the same page again from Earlier asks"
OPENRAPPTER_OPEN_PAST=1 "$BIN" > "$OUT/1b.log" 2>&1 & APP=$!
for _ in $(seq 1 40); do grep -q '^page: showing' "$OUT/1b.log" && break; sleep 0.5; done
sleep 2; shot "$OUT/1b.log" "$OUT/1b-earlier-ask-page.png"; kill $APP 2>/dev/null; wait $APP 2>/dev/null
if grep -q "^page: showing $(grep -o 'page: showing [0-9a-f]*' "$OUT/1.log" | head -1 | cut -d' ' -f3)" "$OUT/1b.log"; then echo "ok: the opened ask shows its page"; else echo "NO: the page did not come back with the ask"; fi

for n in 2 3 4; do
  case $n in
    2) F=tests/fixtures/rapp-html/tidy.html; NAME=container ;;
    3) F=tests/fixtures/rapp-html/in-place/outside.html; NAME=app-asks-for-sites ;;
    4) F="$OUT/changed.html"; NAME=refused
       python3 -c "b=bytearray(open('tests/fixtures/rapp-html/tidy.html','rb').read());t=b'id=\"rapp-html-file-1-0\">';i=b.find(t)+len(t)+10;b[i]=ord('B') if b[i]!=ord('B') else ord('A');open('$F','wb').write(b)" ;;
  esac
  echo "== $n. --show $(basename "$F")"
  "$BIN" --show "$F"
  OPENRAPPTER_DEMO_EXIT=1 "$BIN" > "$OUT/$n.log" 2>&1 &
  APP=$!; for _ in $(seq 1 40); do grep -q '^page: height' "$OUT/$n.log" && break; sleep 0.5; done
  sleep 2; shot "$OUT/$n.log" "$OUT/$n-$NAME.png"; grep '^page: showing' "$OUT/$n.log"; kill $APP 2>/dev/null; wait $APP 2>/dev/null
done
echo "done: $OUT"
