#!/bin/bash
# release-prep: `openrappter login` headless (HOME redirected, no Brainstem reachable) must not sit silent. With no
# side effects it says what it would do and exits at once; it never asks GitHub. Usage: login_headless_repro.sh <bin>
set -u
BIN=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
H=$(cd "$(dirname "$0")/../.." && pwd)/target/login-headless-$$; rm -rf "$H"; mkdir -p "$H"; fail=0
export HOME="$H" OPENRAPPTER_OWN_PORT=1 OPENRAPPTER_MIND= OPENRAPPTER_NO_SIDE_EFFECTS=1
start=$(date +%s)
"$BIN" login > "$H/out" 2>&1 & P=$!
( sleep 10; kill $P 2>/dev/null ) & W=$!
wait $P; rc=$?; kill $W 2>/dev/null
took=$(( $(date +%s) - start )); o=$(cat "$H/out")
echo "rc=$rc took=${took}s: $o"
[ "$took" -le 5 ] || { echo "FAIL: took ${took}s (hangs)"; fail=1; }
echo "$o" | grep -q "would have" || { echo "FAIL: doesn't say what it would have done"; fail=1; }
echo "$o" | grep -q "github.com/login/device" || { echo "FAIL: no sign-in page named"; fail=1; }
[ -e "$H/.openrappter/kernel/src/rapp_brainstem/.copilot_token" ] && { echo "FAIL: wrote a sign-in"; fail=1; }
# Opus review: an unsigned Brainstem answering must not get a /login (which asks GitHub and waits 15 minutes).
FAKE_COPILOT=x FAKE_LOG="$H/calls" python3 "$(dirname "$0")/fake_brainstem.py" "$H/b" > "$H/port" & FB=$!
for _ in $(seq 50); do [ -s "$H/port" ] && break; sleep 0.1; done
start=$(date +%s)
OPENRAPPTER_MIND="http://127.0.0.1:$(cat "$H/port")" "$BIN" login > "$H/out2" 2>&1 & P=$!
( sleep 10; kill $P 2>/dev/null ) & W=$!
wait $P; kill $W 2>/dev/null; kill $FB 2>/dev/null
took=$(( $(date +%s) - start )); echo "unsigned Brainstem: took=${took}s: $(cat "$H/out2")"
grep -q "/login" "$H/calls" 2>/dev/null && { echo "FAIL: the Brainstem got a /login call"; fail=1; }
[ "$took" -le 5 ] || { echo "FAIL: took ${took}s with a Brainstem answering"; fail=1; }
grep -q "would have" "$H/out2" || { echo "FAIL: doesn't say what it would have done"; fail=1; }
rm -rf "$H"; [ $fail = 0 ] && echo PASS || echo FAIL; exit $fail
