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
export HOME="$OUT/home" OPENRAPPTER_MIND="http://127.0.0.1:$PORT" OPENRAPPTER_PERMS_FAKE="mic,screen,ax" OPENRAPPTER_PAGE_PROOF=1 OPENRAPPTER_CHECK=1 OPENRAPPTER_KEEP_CARD=1 OPENRAPPTER_WINDOW_IDS=1   # a click elsewhere meanwhile (someone working) never closes a card here
python3 scripts/proof_pages_mind.py "$PORT" "$OUT/report.json" & MIND=$!
trap 'kill $MIND 2>/dev/null' EXIT
sleep 1

shot() {   # $1 log, $2 picture: only OpenRappter's own card window, by its window number (screencapture -l).
  # Never a rectangle of the screen: whatever else is on the screen (other apps, a private window) is never taken.
  local id; id=$(grep '^windows:' "$1" | tail -1 | sed -n 's/.* panel=\([0-9]*\) shown=true.*/\1/p')
  [ -n "$id" ] && [ "$id" != 0 ] || { echo "no picture: the card was not showing"; return; }
  screencapture -x -o -l"$id" "$2" && echo "picture: $2"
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
if grep 'Use the Report tool' "$OUT/chat.log" | tail -1 | grep -q 'visit 2'; then echo "ok: the page's localStorage was kept and given back when it opened again"; else echo "NO: localStorage was not kept"; fi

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
echo "== 7. a card that needs an answer: its option, pressed in the HTML card"
mkdir -p "$HOME/.openrappter/needs"
printf '{"id":"proof-choice","title":"Keep the old notes?","ctx":"A card drawn by the HTML card.","opts":[{"label":"Keep them","rec":true,"action":"keep"},{"label":"Let them go","action":"go"}],"steer":"steer"}' > "$HOME/.openrappter/needs/proof-choice.json"
OPENRAPPTER_PAGE_PRESS="Let them go" OPENRAPPTER_DEMO_EXIT=1 "$BIN" > "$OUT/7.log" 2>&1 & APP=$!
for _ in $(seq 1 40); do [ -f "$HOME/.openrappter/needs/proof-choice.answer.json" ] && break; sleep 0.5; done
kill $APP 2>/dev/null; wait $APP 2>/dev/null
if grep -q '"label":"Let them go"' "$HOME/.openrappter/needs/proof-choice.answer.json" 2>/dev/null; then echo "ok: the option pressed in the HTML card answered the card"; else echo "NO: the card was not answered"; fi

echo "== 8. the same kind of card, steered by typing in its field"
rm -f "$HOME/.openrappter/needs/"proof-*.json
printf '{"id":"proof-steer","title":"Tidy the downloads folder?","opts":[{"label":"Yes","rec":true,"action":"yes"}],"steer":"steer"}' > "$HOME/.openrappter/needs/proof-steer.json"
OPENRAPPTER_CARD_TYPE="only the installers" OPENRAPPTER_DEMO_EXIT=1 "$BIN" > "$OUT/8.log" 2>&1 & APP=$!
for _ in $(seq 1 40); do [ -f "$HOME/.openrappter/needs/proof-steer.answer.json" ] && break; sleep 0.5; done
kill $APP 2>/dev/null; wait $APP 2>/dev/null
if grep -q '"label":"only the installers"' "$HOME/.openrappter/needs/proof-steer.answer.json" 2>/dev/null; then echo "ok: words typed in the HTML card steered it"; else echo "NO: not steered"; fi

echo "== 9. an ask typed in the HTML card's box"
rm -f "$HOME/.openrappter/needs/"proof-*.json
OPENRAPPTER_PAGE_ASK="show me a live page" OPENRAPPTER_CARD_TYPE="typed in the card" OPENRAPPTER_DEMO_EXIT=1 "$BIN" > "$OUT/9.log" 2>&1 & APP=$!
for _ in $(seq 1 60); do grep -q '"typed in the card' "$OUT/chat.log" && break; sleep 0.5; done
kill $APP 2>/dev/null; wait $APP 2>/dev/null
if grep -q '^typed: typed in the card' "$OUT/9.log" && grep -q '"typed in the card' "$OUT/chat.log"; then echo "ok: an ask typed in the HTML box went through /chat"; else echo "NO: the typed ask did not go through"; fi

echo "== 10. memory: what the card costs while open, and nothing once it has been away"
"$BIN" --show tests/fixtures/rapp-html/in-place/plain.html > /dev/null
OPENRAPPTER_RELEASE_AFTER=3 OPENRAPPTER_PAGE_PRESS="Done" "$BIN" > "$OUT/10.log" 2>&1 & APP=$!
for _ in $(seq 1 40); do grep -q '^page: web content [0-9]' "$OUT/10.log" && break; sleep 0.25; done
WPID=$(grep -o '^page: web content [0-9]*' "$OUT/10.log" | head -1 | awk '{print $4}')
RSS=$(ps -o rss= -p "$WPID" 2>/dev/null | tr -d ' ')
for _ in $(seq 1 40); do grep -q 'web view let go' "$OUT/10.log" && break; sleep 0.5; done
sleep 3; kill $APP 2>/dev/null; wait $APP 2>/dev/null
echo "web content $WPID used $((${RSS:-0} / 1024)) MB while the card was open"
if grep -q 'web view let go' "$OUT/10.log" && ! ps -p "$WPID" > /dev/null 2>&1; then echo "ok: let go once the card was away, and its web content process ended"; else echo "NO: the web content stayed"; fi

echo "== 11. your own Earlier asks page that drops an ask: the card uses the factory page instead"
mkdir -p "$HOME/.openrappter/ui"
cat > "$HOME/.openrappter/ui/history.html" <<'HTML'
<!doctype html><html><body><p id="o">mine</p><script>
addEventListener('message',function(e){var d=e.data;if(!d||d.type!=='rapp:cartridge')return;var rows=(d.context.data.rows||[]).slice(1);
document.getElementById('o').innerHTML='';rows.forEach(function(r){var p=document.createElement('p');p.setAttribute('data-item',String(r.n));p.textContent=r.asked;document.getElementById('o').appendChild(p);});});
parent.postMessage({type:'rapp:get_cartridge'},'*');
</script></body></html>
HTML
OPENRAPPTER_OPEN_PAST=1 "$BIN" > "$OUT/11.log" 2>&1 & APP=$!
for _ in $(seq 1 40); do grep -q '^frame: factory page' "$OUT/11.log" && break; sleep 0.5; done
kill $APP 2>/dev/null; wait $APP 2>/dev/null
if grep -q '^frame: your page .* sealed: false' "$OUT/11.log" && grep -q '^frame: factory page .* sealed: true' "$OUT/11.log"; then echo "ok: your page that dropped an ask was not used; the factory page showed them all"; else echo "NO: the seal did not hold"; fi
rm -f "$HOME/.openrappter/ui/history.html"

echo "== 12. the official MCP Apps client (@modelcontextprotocol/ext-apps, pinned) in the card, against its shell"
python3 scripts/sdk_page.py "$OUT/sdk.html" > /dev/null && "$BIN" --show "$OUT/sdk.html" > /dev/null
OPENRAPPTER_DEMO_EXIT=1 "$BIN" > "$OUT/12.log" 2>&1 & APP=$!
for _ in $(seq 1 60); do grep -q '"SDK ASKED' "$OUT/chat.log" 2>/dev/null && break; sleep 0.5; done
sleep 1; shot "$OUT/12.log" "$OUT/12-official-client.png"; kill $APP 2>/dev/null; wait $APP 2>/dev/null
python3 - "$OUT/chat.log" <<'PY'
import json, sys
rep = [l for l in open(sys.argv[1]) if l.startswith('"Use the Report tool') and '"sdk"' in json.loads(l)]
if not rep: print("NO: the official client sent no report"); sys.exit()
r = json.loads(json.loads(rep[-1])[len("Use the Report tool with "):])["sdk"]
for k, v in r.items(): print(("ok " if v["ok"] else "NO ") + "official client: " + k + ": " + v["t"])
PY
if grep -q '"SDK ASKED' "$OUT/chat.log"; then echo "ok: the official client's sendMessage reached /chat as an ask"; else echo "NO: sendMessage did not arrive"; fi

# The owner's keyboard and pointer are never taken: the card is never the focused window in any run here.
# (A person clicking the card while a run shows it makes it active, and that is theirs to do: only "by itself" fails.)
if grep -hq '^became key: by itself' "$OUT"/*.log; then echo "NO: a run took the keyboard by itself"; else echo "ok: no run took the keyboard or pointer ($(grep -h 'panel shown:' "$OUT"/*.log | wc -l | tr -d ' ') looks, $(grep -h '^became key: a click' "$OUT"/*.log | wc -l | tr -d ' ') clicks by someone)"; fi
echo "done: $OUT"
