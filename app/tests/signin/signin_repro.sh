#!/bin/bash
# Repro for panel-1 #1 and #8 with HOME redirected, a fake signed-in Brainstem on a free port, and no real sign-in.
# Usage: signin_repro.sh <openrappter binary>. Exit 0 only when both issues are fixed.
set -u
BIN=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
HERE=$(cd "$(dirname "$0")" && pwd)
H=$(cd "$HERE/../.." && pwd)/target/signin-home-$$
rm -rf "$H"; mkdir -p "$H"
export HOME="$H" OPENRAPPTER_OWN_PORT=1 OPENRAPPTER_MIND= GH_TOKEN= GITHUB_TOKEN=
unset OPENRAPPTER_KERNEL_DIR
fail=0
cd "$H"
# --- #1: signed out, one line with the exact command; notes and recall still work.
o=$("$BIN" --say "Draft a reply to Jordan from buyer.txt in my voice using my notes" 2>&1)
echo "#1a: $o"
echo "$o" | grep -q "openrappter login" || { echo "FAIL #1a: no CLI sign-in command"; fail=1; }
echo "$o" | grep -q "open my menu" && { echo "FAIL #1a: GUI-only prompt"; fail=1; }
"$BIN" --say "Please remember my client glossary for Acme: always use 'customer' never 'client', use metric units, and formal 'usted'." >/dev/null 2>&1
o=$("$BIN" --say "What are Acme's preferences?" 2>&1)
echo "#1b: $o"
echo "$o" | grep -qi "metric" || { echo "FAIL #1b: saved note not recalled"; fail=1; }
o=$("$BIN" login --help 2>&1); echo "#1c: $o"
echo "$o" | grep -qi "device\|code" || { echo "FAIL #1c: no login command"; fail=1; }
# --- d1-maria (SUS 20): signed out, a plan question in a folder with PLAN.md gets plain words and her file.
printf '# BirthdayCakes launch plan\n- bake at home\n' > PLAN.md
o=$("$BIN" --say "How do I update my BirthdayCakes launch plan for my real bakery instead of a home kitchen?" 2>&1); echo "#maria: $o"
echo "$o" | grep -qiwE "brainstem|port|estate" && { echo "FAIL #maria: jargon in the signed-out answer"; fail=1; }
echo "$o" | grep -q "pack try daily-ops --import PLAN.md" || { echo "FAIL #maria: doesn't point at her PLAN.md"; fail=1; }
echo "$o" | grep -q "github.com/signup" || { echo "FAIL #maria: no line for people without GitHub"; fail=1; }
echo "$o" | grep -q "Sign in to let me think with AI" && echo "$o" | grep -q "Meanwhile I'll keep your notes and work on files on this computer" || { echo "FAIL #maria: not the app's plain sign-in words"; fail=1; }
rm -f PLAN.md
# --- #8: --estate use <port> on a signed-in Brainstem routes --say there.
python3 "$HERE/fake_brainstem.py" "$H/other-brainstem" > "$H/port" & FB=$!
for _ in $(seq 50); do [ -s "$H/port" ] && break; sleep 0.1; done
P=$(cat "$H/port")
o=$(OPENRAPPTER_FIND_PORTS=$P "$BIN" --find 2>&1); echo "#find: $(echo "$o" | grep -i brainstem)"
echo "$o" | grep -q "RAPP Brainstem: ready" || { echo "FAIL #find: signed-in Brainstem on $P not ready"; fail=1; }
FAKE_COPILOT=x python3 "$HERE/fake_brainstem.py" "$H/unsigned-brainstem" > "$H/port2" & FB2=$!
for _ in $(seq 50); do [ -s "$H/port2" ] && break; sleep 0.1; done
o=$(OPENRAPPTER_FIND_PORTS=$(cat "$H/port2") "$BIN" --find 2>&1); echo "#find unsigned: $(echo "$o" | grep -i "rapp brainstem")"
echo "$o" | grep -q "RAPP Brainstem: not signed in" || { echo "FAIL #find: unsigned Brainstem reported ready"; fail=1; }
kill $FB2 2>/dev/null
o=$(OPENRAPPTER_ESTATE_PORTS=$P "$BIN" --say "Draft a reply to Jordan" 2>&1); echo "#8 hint: $o"
echo "$o" | grep -q "openrappter connect" || { echo "FAIL #8 hint: signed-out line doesn't offer the running signed-in assistant"; fail=1; }
o=$(OPENRAPPTER_ESTATE_PORTS=$P "$BIN" connect 2>&1); echo "#8 connect: $o"
echo "$o" | grep -qiwE "brainstem|port|estate" && { echo "FAIL #8 connect: jargon"; fail=1; }
echo "$o" | grep -q "using your signed-in assistant now" || { echo "FAIL #8 connect: openrappter connect didn't pick the signed-in assistant"; fail=1; }
o=$("$BIN" --estate use "$P" 2>&1); echo "#8 use: $o"
o=$("$BIN" --say "Run pytest on proj/ and tell me which test fails." 2>&1); echo "#8: $o"
echo "$o" | grep -q "FAKE-BRAINSTEM" || { echo "FAIL #8: --say not routed to the chosen Brainstem"; fail=1; }
echo "$o" | grep -q "no AI to think" && { echo "FAIL #8: says no AI while the chosen Brainstem answered"; fail=1; }
kill $FB 2>/dev/null
rm -rf "$H"
[ $fail = 0 ] && echo PASS || echo FAIL
exit $fail
