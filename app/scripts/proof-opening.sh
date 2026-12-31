#!/usr/bin/env bash
# Proof for the opening (opening.rs, mac_opening.rs, ui/opening.html) in the real WKWebView and with the real tile.
# Four throwaway homes at the same time: somebody who allows everything, somebody who says no to everything, one who
# comes back in the middle, and one who was here before. macOS is never asked: what is "granted" is read from a file,
# which this script changes when the tile shows, as a person would in System Settings.
# The windows stay behind everybody else's and take neither keyboard nor pointer. Pictures by window number, in $OUT.
set -u
cd "$(dirname "$0")/.."
BIN=${BIN:-${CARGO_TARGET_DIR:-target}/debug/openrappter}
[ -x "$BIN" ] || { echo "NO: no app binary at $BIN (build it, or set BIN)"; exit 1; }
OUT=${OUT:-$(mktemp -d "${TMPDIR:-/tmp}/openrappter-opening-proof.XXXXXX")} || exit 1
mkdir -p "$OUT"; echo "Proof: $OUT"
# What a person would press, by the heading they read. Each heading is reported once, after it stood for a while.
driver() { cat <<JS
(function(){var plan=$1,seen="",since=0,did={},R=function(x){window.__TAURI_INTERNALS__.invoke("opening_request",{raw:JSON.stringify({t:"saw",x:x})})};
setInterval(function(){try{var e=document.querySelector("#view h1"),t=e?e.textContent:"";if(t!==seen){seen=t;since=Date.now();R(opening.at().step+" | "+t);return}
if(!t||did[t]||Date.now()-since<2200)return;var p=plan[t];if(!p)return;did[t]=1;
if(p==="keys"){opening.event({type:"pressed",down:true});setTimeout(function(){opening.event({type:"pressed",down:false})},300);return}
var b=[].slice.call(document.querySelectorAll("#view button")).filter(function(b){return b.textContent.indexOf(p)>=0})[0];
if(b)b.click();else R("ERR no button "+p+" at "+t)}catch(x){R("ERR "+x)}},200)})()
JS
}
YES='{"Talk, and it gets done":"Set up","Let me hear you":"Turn on the micro","You woke me up":"Continue","Choose who thinks for me":"Stay on this Mac","Let me help on screen":"Open System Settings","You’re in control":"Continue","Call me from anywhere":"keys","There I am":"Continue","Ask “What can you do?”":"Skip","Ask “What does this say?”":"Skip","Click where you write, then talk":"Skip","I’m ready when you are":"Meet your herd"}'
NO='{"Talk, and it gets done":"Set up","Let me hear you":"Turn on the micro","I can’t hear you yet":"Type instead","Choose who thinks for me":"Decide later","Let me help on screen":"Not now","Some access is still off":"Continue for now","I live in your menu bar":"Continue"}'
start() {   # name, opening, granted, plan
  local d="$OUT/$1"; rm -rf "$d"; mkdir -p "$d/home//.openrappter/onboarding"; printf '%s' "$3" > "$d/granted"
  [ -n "${SEED:-}" ] && eval "$SEED"
  HOME="$d/home" OPENRAPPTER_NO_UI=1 OPENRAPPTER_CHECK=1 OPENRAPPTER_BEHIND=1 OPENRAPPTER_WINDOW_IDS=1 OPENRAPPTER_OPENING="$2" \
    OPENRAPPTER_MIND=http://127.0.0.1:9 OPENRAPPTER_OWN_PORT=9 OPENRAPPTER_PERMS_FAKE="@$d/granted" OPENRAPPTER_OPENING_HEARS="hello there|hello there wake up" \
    OPENRAPPTER_OPENING_DO="$(driver "$4")" "$BIN" > "$d/app.log" 2>&1 & PIDS+=($!)
}
shots() {   # a picture of each heading as it stands, and of each tile
  local d="$OUT/$1" n=0 t=0 w id
  while [ $SECONDS -lt $END ]; do
    w=$(grep -c 'SAW ' "$d/app.log" 2>/dev/null); id=$(sed -n 's/^opening window: \([0-9]*\).*/\1/p' "$d/app.log" 2>/dev/null | tail -1)
    if [ "${w:-0}" -gt "$n" ] && [ -n "$id" ]; then n=$w; sleep 1.5; screencapture -x -o -l"$id" "$d/$(printf %02d "$n").png" 2>/dev/null; fi
    w=$(grep -c '^tile: ' "$d/app.log" 2>/dev/null)
    if [ "${w:-0}" -gt "$t" ]; then t=$w; id=$(sed -n 's/^tile: \([0-9]*\).*/\1/p' "$d/app.log" | tail -1); sleep 1; screencapture -x -o -l"$id" "$d/tile-$t.png" 2>/dev/null
      case $t in 1) printf 'mic,ax' > "$d/granted";; 2) printf 'mic,ax,screen' > "$d/granted";; esac; fi
    sleep 0.2
  done
}
PIDS=(); END=$((SECONDS + ${FOR:-58}))
start yes auto mic "$YES"
start no auto none "$NO"
SEED='printf "{\"schema\":1,\"step\":\"access\"}" > "$d/home//.openrappter/onboarding/opening.json"' start again auto mic '{}'
SEED='printf "opened\n" > "$d/home//.openrappter/opened"; echo 1 > "$d/home//.openrappter/onboarding/welcomed"' start before auto mic,ax,screen '{}'
shots yes & A=$!; shots no & B=$!; shots again & C=$!
wait $A $B $C
kill "${PIDS[@]}" 2>/dev/null; wait "${PIDS[@]}" 2>/dev/null
fail=0; check() { local label=$1; shift; if "$@"; then echo "ok: $label"; else echo "NO: $label"; fail=1; fi; }
has() { grep -q -- "$2" "$OUT/$1/app.log"; }; hasnt() { ! has "$@"; }
kept() { python3 -c 'import json,sys; o=json.load(open(sys.argv[1])); sys.exit(not eval(sys.argv[2],{"o":o}))' "$OUT/$1/home//.openrappter/onboarding/opening.json" "$2"; }
check "a new computer: it opens by itself" has yes 'SAW .*welcome |'
check "asked for the microphone, then it wakes to the words" has yes 'SAW .*voice | You woke me up'
check "a tile for Accessibility" has yes '^tile: [0-9]* for Accessibility'
check "turned on: noticed, and the second list follows by itself" has yes '^tile: [0-9]* for Screen'
check "both on: said so" has yes "SAW .*access | You’re in control"
check "the keys answer" has yes 'SAW .*shortcut | There I am'
check "all three are practiced" has yes 'SAW .*practice | Click where you write'
check "it ends, and is remembered as done" kept yes 'o["done"]'
check "then the chat opens, with the herd in it" bash -c "sed -n '/^opening: Finish/,\$p' '$OUT/yes/app.log' | grep -q '^chat window:'"
check "it counts as opened" test -e "$OUT/yes/home//.openrappter/opened"
check "no microphone: said plainly" has no 'SAW .*mic | I can’t hear you yet'
check "no to everything still ends well" has no 'SAW .*ready | I’m ready when you are'
check "what was put off is kept" kept no 'o["typing"] and o["not_now"]'
check "no tile without a press" hasnt no '^tile:'
check "coming back: the same step" has again 'SAW .*access |'
check "coming back: not from the start" hasnt again 'SAW .*welcome |'
check "who was here before is left alone" hasnt before 'opening window'
check "nothing went wrong in a page" bash -c "! grep -h 'ERR ' '$OUT'/*/app.log"
exit $fail
