#!/usr/bin/env bash
# Proof for the tray's face (ui/tray.html inside ui/shell.html, TRAY.md) in the real WKWebView: a click on the creature
# opens the card, the face draws it, machinery (Pin, Record) waits behind "More", and a tucked button still presses
# its tag in the app. A mock host cannot show that the real web view honours the face's CSS and the app reads its
# messages. Own home, no mind; the face reports through {t:"error"}, which OPENRAPPTER_PAGE_PROOF prints.
set -u
cd "$(dirname "$0")/.."
BIN=${BIN:-${CARGO_TARGET_DIR:-target}/release/openrappter}
[ -x "$BIN" ] || { echo "NO: no app binary at $BIN (build it, or set BIN)"; exit 1; }
OUT=${OUT:-/tmp/openrappter-tray-proof}
rm -rf "$OUT"; mkdir -p "$OUT/home//.openrappter/onboarding"
H="$OUT/home"; printf 'opened\n' > "$H/.openrappter/opened"; echo 1 > "$H/.openrappter/onboarding/welcomed"
JS='(function(){function say(x){window.webkit.messageHandlers.rappter.postMessage(JSON.stringify({t:"error",message:("TRAY "+x).slice(0,290)}))}
try{var all=function(s){return [].slice.call(document.querySelectorAll(s))};
var vis=all("#out button").filter(function(b){return b.offsetParent}).map(function(b){return b.textContent.trim()});
var more=document.querySelector("#out button[aria-label=More]");
say("face="+(typeof window.trayFace)+" more="+(more?more.getAttribute("aria-expanded"):"none")+" title="+document.title);
say("visible="+vis.join("|"));
if(more){more.click();var pin=all(".tuck button").filter(function(b){return /Pin$/.test(b.textContent.trim())})[0];
say("opened="+more.getAttribute("aria-expanded")+" pinshown="+!!(pin&&pin.offsetParent));if(pin)pin.click();}
}catch(e){say("ERR "+e)}})()'
( HOME="$H" OPENRAPPTER_MIND=http://127.0.0.1:9 OPENRAPPTER_PERMS_FAKE="mic,screen,ax" OPENRAPPTER_KEEP_CARD=1 OPENRAPPTER_CLICK=3 \
  OPENRAPPTER_PAGE_PROOF=1 OPENRAPPTER_CARD_DO="$JS" "$BIN" > "$OUT/app.log" 2>&1 ) & APP=$!
sleep 14; kill $APP 2>/dev/null; wait $APP 2>/dev/null
fail=0; check() { if eval "$2"; then echo "ok: $1"; else echo "NO: $1"; fail=1; fi; }
check "the face drew the card" "grep -q 'TRAY face=function' '$OUT/app.log'"
check "Pin and Record wait behind More" "grep 'TRAY visible=' '$OUT/app.log' | grep -v 'Pin\|Record' | grep -q ."
check "More says it is closed, then open" "grep -q 'more=false' '$OUT/app.log' && grep -q 'opened=true pinshown=true' '$OUT/app.log'"
check "a tucked Pin still presses in the app" "grep -q 'card: pressed' '$OUT/app.log'"
grep 'TRAY \|card: pressed' "$OUT/app.log" | sed 's/^/  /'
exit $fail
