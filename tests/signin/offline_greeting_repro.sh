#!/bin/bash
# Repro (train-12 Opus NO-GO): greetings and thanks never reply with notes, and a note lookup only answers questions.
BIN=${1:-target/release/openrappter}; H=$PWD/target/greet-home-$$; rm -rf "$H"; mkdir -p "$H"; fail=0
P='(version 1)(allow default)(deny network-outbound (remote ip "localhost:18790") (remote ip "localhost:7071") (remote ip "localhost:7181") (with send-signal SIGKILL))'
say() { HOME="$H" OPENRAPPTER_TEST=1 OPENRAPPTER_NO_SIDE_EFFECTS=1 sandbox-exec -p "$P" "$BIN" --say "$1" 2>&1; }
say "remember send thanks card to Ana" >/dev/null; say "remember good morning routine is yoga" >/dev/null
no() { local out; out=$(say "$1"); if [[ $out == *"$2"* || $out == *"Sign in to let me think"* ]]; then echo "FAIL [$1] -> ${out:0:100}"; fail=1; else echo "ok   [$1]"; fi; }
yes() { local out; out=$(say "$1"); if [[ $out != *"$2"* ]]; then echo "FAIL [$1] -> ${out:0:100}"; fail=1; else echo "ok   [$1]"; fi; }
no "thanks" "From your notes"
no "thank you" "From your notes"
no "good morning" "From your notes"
no "hi" "From your notes"
nonotes() { local out; out=$(say "$1"); if [[ $out == *"From your notes"* ]]; then echo "FAIL [$1] -> ${out:0:100}"; fail=1; else echo "ok   [$1]"; fi; }
nonotes "yoga"
yes "what's my yoga?" "yoga"
rm -rf "$H"; [ $fail = 0 ] && echo PASS || { echo FAIL; exit 1; }
