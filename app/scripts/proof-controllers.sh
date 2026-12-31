#!/bin/bash
# Proof: in an empty home, the app itself lays down decide + ask and keeps them running:
# a ready card becomes a decision, the person's press is recorded, the ask page is written. Nothing else runs them.
set -u
APP=${APP:-/Applications/OpenRappter.app/Contents/MacOS/openrappter}
H=$(mktemp -d /tmp/orp-ctl-proof.XXXX); O=$H/.openrappter
mkdir -p "$O/onboarding" "$O/boards"; touch "$O/opened" "$O/onboarding/welcomed"
cat > "$O/boards/decision_cards.json" <<'J'
{"cards":[{"id":"proof-1","ready":true,"settled":false,"q":"Keep the new layout?","headline":"The new layout tested fine: keep it?",
"call":"Keep: it passed","answers":[{"label":"Keep","does":"keeps it","short":"nothing changes"},{"label":"Undo","does":"goes back","short":"old layout back"}]}]}
J
HOME=$H OPENRAPPTER_MIND=http://127.0.0.1:9 OPENRAPPTER_OWN_PORT=9 "$APP" >/dev/null 2>&1 & PID=$!
pass=0; fail=0; t() { if eval "$2"; then echo "  ok    $1"; pass=$((pass+1)); else echo "  FAIL  $1"; fail=$((fail+1)); fi; }
for i in $(seq 60); do [ -f "$O/needs/decide-proof-1.json" ] && [ -f "$O/ask/home.html" ] && break; sleep 2; done
t "controllers laid down by the app" '[ -f "$O/controllers/decide/decide_agent.py" ] && [ -f "$O/controllers/ask/ask_agent.py" ]'
t "ready card offered as one decision, pick first" 'grep -q "\"rec\": true" "$O/needs/decide-proof-1.json" && grep -q "\"source\": \"decide\"" "$O/needs/decide-proof-1.json"'
t "ask page written" 'grep -q "onclick=\"ask(" "$O/ask/home.html"'
echo '{"label":"Keep → nothing changes"}' > "$O/needs/decide-proof-1.answer.json"
for i in $(seq 80); do [ -f "$O/boards/answered.json" ] && break; sleep 2; done
t "press recorded by the app's own decide" 'grep -q "\"Keep\"" "$O/boards/answered.json"'
t "answered decision withdrawn from the tray" '[ ! -f "$O/needs/decide-proof-1.json" ]'
kill $PID 2>/dev/null; wait $PID 2>/dev/null; rm -rf "$H"
echo "$pass of $((pass+fail))"; [ $fail -eq 0 ]
