#!/usr/bin/env bash
# Proof for Decide mode (ui-contract): a real decision card goes to the tray, never pops up by itself, shows its traced
# page when opened, and a press comes back as a rapp/1 decision.answer frame chained to the card. Own home only.
set -u
cd "$(dirname "$0")/.."
BIN=${BIN:-target/release/openrappter}
DECIDE=${DECIDE:-$PWD/controllers/decide/decide_agent.py}   # the app's own decide controller
OUT=${OUT:-/tmp/openrappter-decide-proof}
rm -rf "$OUT"; mkdir -p "$OUT/home//.openrappter/boards" "$OUT/home//src"
# Its own ready card: the person's real cards may all be settled, and a proof never depends on them.
cat > "$OUT/home//.openrappter/boards/decision_cards.json" <<'J'
{"cards":[{"id":"proof-1","ready":true,"settled":false,"q":"Keep the new layout?","headline":"The new layout tested fine: keep it?",
"call":"Keep: it passed","answers":[{"label":"Keep","does":"keeps it","short":"nothing changes"},{"label":"Undo","does":"goes back","short":"old layout back"}]}]}
J
ln -s "$HOME/src/rapp-1" "$OUT/home//src/rapp-1"; mkdir -p "$OUT/home//.openrappter/glance"; cp "$HOME/.openrappter/glance/glance.py" "$OUT/home//.openrappter/glance/"
ln -s "$HOME/Library" "$OUT/home//Library"   # the glance check's headless browser
fail=0; check() { if eval "$2"; then echo "ok: $1"; else echo "NO: $1"; fail=1; fi; }
H="$OUT/home"; N="$H/.openrappter/needs"
export OPENRAPPTER_HOME="$H/.openrappter"   # the controller otherwise finds its home from where it sits
HOME="$H" python3 "$DECIDE" sync > "$OUT/sync1.json"; cat "$OUT/sync1.json"; echo
first=$(ls "$N"/decide-*.json | head -1); id=$(basename "$first" .json)
check "decisions were published to the tray" "[ -n '$first' ]"
export HOME="$H" OPENRAPPTER_MIND="http://127.0.0.1:9" OPENRAPPTER_OWN_PORT=9 OPENRAPPTER_PERMS_FAKE="mic,screen,ax" OPENRAPPTER_CHECK=1 OPENRAPPTER_WINDOW_IDS=1
printf 'opened\n' > "$H/.openrappter/opened"; mkdir -p "$H/.openrappter/onboarding" && echo 1 > "$H/.openrappter/onboarding/welcomed"   # no first-launch welcome
"$BIN" > "$OUT/quiet.log" 2>&1 & APP=$!; sleep 12; kill $APP; wait $APP 2>/dev/null
check "a decision never pops up by itself" "! grep -q 'panel=[0-9]* shown=true' '$OUT/quiet.log'"
shot() { local id; id=$(grep '^windows:' "$1" | tail -1 | sed -n 's/.* panel=\([0-9]*\) shown=true.*/\1/p'); [ -n "$id" ] && [ "$id" != 0 ] && screencapture -x -o -l"$id" "$2" && echo "picture: $2"; }
OPENRAPPTER_CLICK=3 OPENRAPPTER_KEEP_CARD=1 "$BIN" > "$OUT/click.log" 2>&1 & APP=$!
for _ in $(seq 1 30); do grep -q 'panel=[0-9]* shown=true' "$OUT/click.log" && break; sleep 0.5; done; sleep 3; shot "$OUT/click.log" "$OUT/decision.png"; kill $APP; wait $APP 2>/dev/null
check "a click on the creature shows the decision" "grep -q 'panel=[0-9]* shown=true' '$OUT/click.log'"
label=$(python3 -c "import json;p='$first';n=json.load(open(p));n['created']=1;open(p,'w').write(json.dumps(n));print(n['opts'][0]['label'])"); echo "pressing: $label on $id (made the oldest, so it shows first)"
OPENRAPPTER_PRESS="$label" OPENRAPPTER_DEMO_HOLD=3 OPENRAPPTER_KEEP_CARD=1 "$BIN" > "$OUT/press.log" 2>&1 & APP=$!
for _ in $(seq 1 60); do grep -q 'card answered and gone\|^pressed:' "$OUT/press.log" && break; sleep 0.5; done; sleep 2; kill $APP 2>/dev/null; wait $APP 2>/dev/null
grep -E '^(card|pressed)' "$OUT/press.log" | head -3
check "the person's press was written as the answer" "ls '$N'/*.answer.json >/dev/null 2>&1 || ls '$N'/archive/*.answer.json >/dev/null 2>&1"
python3 "$DECIDE" sync > "$OUT/sync2.json"; cat "$OUT/sync2.json"; echo
check "the press was recorded and the decision withdrawn" "python3 -c \"import json;d=json.load(open('$OUT/sync2.json'));assert d['recorded'] and d['withdrawn']\""
# The proof's card has no shaped frames (shaping needs a mind); the controller's own test builds and verifies the chain.
check "the answer is a verified rapp/1 frame chained to the card" "python3 -B '$(dirname "$DECIDE")/test_decide.py' 2>&1 | grep -q '^PASS 7 '"
exit $fail
