#!/bin/bash
# Repro: with no Brainstem (test mode, NO_SIDE_EFFECTS), asks that a no-model answer can handle never hit the sign-in wall.
# Runs inside the default-ports tripwire so a pass can never come from the person's own Brainstem.
BIN=${1:-target/release/openrappter}; H=$PWD/target/offline-home-$$; rm -rf "$H"; mkdir -p "$H"
WALL="Sign in to let me think"; fail=0
P='(version 1)(allow default)(deny network-outbound (remote ip "localhost:18790") (remote ip "localhost:7071") (remote ip "localhost:7181") (with send-signal SIGKILL))'
say() { HOME="$H" OPENRAPPTER_TEST=1 OPENRAPPTER_NO_SIDE_EFFECTS=1 sandbox-exec -p "$P" "$BIN" --say "$1" 2>&1; }
check() { local out; out=$(say "$1"); if [[ $out == *"$WALL"* || $out != *"$2"* ]]; then echo "FAIL $1 -> ${out:0:100}"; fail=1; else echo "ok   $1"; fi; }
check "what time is it" "It's "
check "what's the date" "Today is"
say "Remind me tomorrow to do meal prep" >/dev/null
check "What are my reminders?" "meal prep"
say "remember my dentist is Dr Lee" >/dev/null
check "who is my dentist?" "Dr Lee"
check "what do you remember?" "meal prep"
check "what can you do" "I "
rm -rf "$H"; [ $fail = 0 ] && echo PASS || { echo FAIL; exit 1; }
