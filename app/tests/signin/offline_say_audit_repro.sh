#!/bin/bash
# Repro (train-12 #1, d2-kwame): with no mind, every --say that sets, reads or clears a note or reminder works
# locally and never hits the sign-in wall. Runs under the 18790/7071/7181 tripwire.
BIN=${1:-target/release/openrappter}; H=$PWD/target/audit-home-$$; rm -rf "$H"; mkdir -p "$H"
WALL="Sign in to let me think"; fail=0
P='(version 1)(allow default)(deny network-outbound (remote ip "localhost:18790") (remote ip "localhost:7071") (remote ip "localhost:7181") (with send-signal SIGKILL))'
say() { HOME="$H" OPENRAPPTER_TEST=1 OPENRAPPTER_NO_SIDE_EFFECTS=1 sandbox-exec -p "$P" "$BIN" --say "$1" 2>&1; }
book() { cat "$H"/.openrappter/memory/*.txt 2>/dev/null; }
d() { date -v+"$1" +%F; }
# $1 ask, $2 text the reply must contain (or ""), $3 text the book must then contain (or "")
check() { local out; out=$(say "$1"); local rc=$?
  if [[ $rc -ne 0 || $out == *"$WALL"* || $out != *"$2"* || $(book) != *"$3"* ]]; then echo "FAIL [$1] -> ${out:0:110}"; fail=1; else echo "ok   [$1]"; fi; }
T=$(d 1d)
check "Remind me tomorrow to call my landlord" "" "call my landlord (due $T)"
check "remind me tomorrow to follow up rent unit 4" "" "follow up rent unit 4 (due $T)"
check "remind me on 2026-12-18 to email accountant re Q4" "" "email accountant re Q4 (due 2026-12-18)"
check "remind me to pay hosting invoice on 2026-12-22" "" "pay hosting invoice (due 2026-12-22)"
check "remind me on friday to pay rent" "" "pay rent (due "
check "keep a note: gate code 4471" "" "gate code 4471"
check "What are my reminders?" "call my landlord" ""
check "What did I ask you to remind me about?" "follow up rent unit 4" ""
check "remember that my sister is Ana" "" "sister is Ana"
check "what's my sister's name?" "Ana" ""
check "I already called my landlord. Clear those reminders." "" ""
[[ $(book) == *"call my landlord"* ]] && { echo "FAIL landlord reminder not cleared"; fail=1; } || echo "ok   [cleared]"
check "hi" "" ""
check "what time is it" "It's " ""
rm -rf "$H"; [ $fail = 0 ] && echo PASS || { echo FAIL; exit 1; }
