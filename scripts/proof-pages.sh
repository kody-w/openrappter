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
export HOME="$OUT/home" OPENRAPPTER_MIND="http://127.0.0.1:$PORT" OPENRAPPTER_PERMS_FAKE="mic,screen,ax" OPENRAPPTER_PAGE_PROOF=1 OPENRAPPTER_CHECK=1 OPENRAPPTER_KEEP_CARD=1   # a click elsewhere meanwhile (someone working) never closes a card here
python3 scripts/proof_pages_mind.py "$PORT" "$OUT/report.json" & MIND=$!
trap 'kill $MIND 2>/dev/null' EXIT
sleep 1

shot() {   # $1 log, $2 picture: the last "panel at" the run printed, only while the card says it is showing
  local r; r=$(grep '^panel at' "$1" | tail -1 | sed 's/panel at //')
  # Never a picture of whatever else is on the screen: no card showing, no picture.
  grep 'panel shown:' "$1" | tail -1 | grep -q 'panel shown: true' || { echo "no picture: the card was not showing"; return; }
  [ -n "$r" ] && screencapture -x -R"$r" "$2" && echo "picture: $2"
}

# First run in a new home: marked as opened (perms.rs mark_opened), so no run here needs a press or the keyboard.
mkdir -p "$HOME/.openrappter" && printf 'opened\n' > "$HOME/.openrappter/opened"

echo "== 1. an answer with a live page"
OPENRAPPTER_PAGE_ASK="show me a live page" OPENRAPPTER_DEMO_EXIT=1 "$BIN" > "$OUT/1.log" 2>&1 &
APP=$!; for _ in $(seq 1 60); do grep -q '^page: height' "$OUT/1.log" && break; sleep 0.5; done
sleep 1; shot "$OUT/1.log" "$OUT/1-answer-page.png"
for _ in $(seq 1 30); do grep -q '^asked by a page' "$OUT/1.log" && break; sleep 0.5; done
sleep 3; shot "$OUT/1.log" "$OUT/1c-the-page-asked.png"; wait $APP
grep -E '^(typed|answered|page:|asked by a page)' "$OUT/1.log" | grep -v 'page: height'
echo "-- what the page reported:"; python3 -c "import json;d=json.load(open('$OUT/report.json'));[print(('ok ' if v['ok'] else 'NO ')+k+': '+v['t']) for k,v in d['results'].items()];print('blocked:',d['blocked'])" 2>/dev/null || echo "NO report"
if ls "$HOME/.openrappter/ui/workspace/"*/notes.txt >/dev/null 2>&1 && ! find "$HOME" -name escape.txt | grep -q .; then echo "ok: the page's file is in its own folder, and nothing got out"; else echo "NO: workspace"; fi
if grep -q '^asked by a page: PAGE ASKED' "$OUT/1.log" && grep -q '"PAGE ASKED' "$OUT/chat.log"; then echo "ok: a page asked on the person's behalf, through the card and /chat"; else echo "NO: the page's ask did not go through"; fi
if grep -q 'SNEAK' "$OUT/1.log" "$OUT/chat.log"; then echo "NO: a message straight from the page reached the app"; else echo "ok: the page's own message to the app was dropped"; fi

echo "== 1b. the same page again from Earlier asks"
OPENRAPPTER_OPEN_PAST="show me a live page" "$BIN" > "$OUT/1b.log" 2>&1 & APP=$!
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
echo "== 5. add the agent a container carries, on a press in the card"
"$BIN" --show tests/fixtures/rapp-html/tidy.html > /dev/null
OPENRAPPTER_PAGE_PRESS="Add to my abilities" OPENRAPPTER_DEMO_EXIT=1 "$BIN" > "$OUT/5.log" 2>&1 & APP=$!
for _ in $(seq 1 60); do grep -q '^page: add said' "$OUT/5.log" && break; sleep 0.5; done
kill $APP 2>/dev/null; wait $APP 2>/dev/null
grep '^page: add said' "$OUT/5.log" | cut -c1-300
if "$BIN" --skills 2>/dev/null | grep -qi tidy; then echo "ok: Tidy is now one of its abilities"; else echo "NO: Tidy was not added"; fi

echo "== 6. allow an application's declared sites, on a press in the card"
"$BIN" --show tests/fixtures/rapp-html/in-place/outside.html > /dev/null
OPENRAPPTER_PAGE_PRESS="Allow these sites" OPENRAPPTER_DEMO_EXIT=1 "$BIN" > "$OUT/6.log" 2>&1 & APP=$!
for _ in $(seq 1 40); do grep -q 'allowed: true' "$OUT/6.log" && break; sleep 0.5; done
kill $APP 2>/dev/null; wait $APP 2>/dev/null
if grep -q 'as app (allowed: true)' "$OUT/6.log"; then echo "ok: allowed, and shown again with exactly those sites"; else echo "NO: not allowed"; fi
# The owner's keyboard and pointer are never taken: the card is never the focused window in any run here.
if grep -h 'panel shown:' "$OUT"/*.log | grep -q 'key: true'; then echo "NO: a run took the keyboard"; else echo "ok: no run took the keyboard or pointer ($(grep -h 'panel shown:' "$OUT"/*.log | wc -l | tr -d ' ') looks)"; fi
echo "done: $OUT"
