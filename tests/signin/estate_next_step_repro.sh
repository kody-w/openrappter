#!/bin/bash
# Repro (train-13, f2-tomasz): every not-signed-in Brainstem row and every use/copy that can't help says why and gives
# one next step (openrappter login); with no mind, a code-fix ask names what works offline (pack try dev).
# Fake Brainstems on free ports only, under the 18790/7071/7181 tripwire.
BIN=${1:-target/release/openrappter}; H=$PWD/target/estate-home-$$; rm -rf "$H"; mkdir -p "$H/other"; fail=0
P='(version 1)(allow default)(deny network-outbound (remote ip "localhost:18790") (remote ip "localhost:7071") (remote ip "localhost:7181") (with send-signal SIGKILL))'
FAKE=$(dirname "$0")/fake_brainstem.py
start() { local log=$H/fake-$1.out; FAKE_COPILOT="✗" python3 "$FAKE" "$2" > "$log" 2>/dev/null & echo $! >> "$H/pids"; for _ in $(seq 50); do [ -s "$log" ] && break; sleep 0.1; done; head -1 "$log"; }
trap 'kill $(cat "$H/pids" 2>/dev/null) 2>/dev/null; rm -rf "$H"' EXIT  # start runs inside $(...): its pids go to a file
OTHER=$(start other "$H/other"); OWN=$(start own "$H/.openrappter/kernel/src/rapp_brainstem")
run() { HOME="$H" OPENRAPPTER_TEST=1 OPENRAPPTER_NO_SIDE_EFFECTS=1 OPENRAPPTER_ESTATE_PORTS="$OTHER,$OWN" OPENRAPPTER_FIND_PORTS="$OTHER,$OWN" sandbox-exec -p "$P" "$BIN" "$@" 2>&1; }
need() { local what=$1; shift; local out; out=$(run "$@"); for w in "openrappter login" "$what"; do [[ $out == *"$w"* ]] || { echo "FAIL [$*] lacks '$w' -> ${out:0:160}"; fail=1; return; }; done; echo "ok   [$*]"; }
need "not signed in" --estate
need "my own" --estate
need "not signed in" --estate use "$OTHER"
need "not signed in" --estate copy "$OTHER"
need "my own" --estate use "$OWN"
need "my own" --estate copy "$OWN"
need "answering" --estate use 1
mkdir -p "$H/fresh"; out=$(HOME="$H/fresh" OPENRAPPTER_TEST=1 OPENRAPPTER_NO_SIDE_EFFECTS=1 sandbox-exec -p "$P" "$BIN" --say "Fix billing_retry/retry.py so the retry backoff works, then verify pytest passes")
[[ $out == *"pack try dev"* ]] && echo "ok   [--say fix …]" || { echo "FAIL [--say fix …] -> ${out:0:160}"; fail=1; }
[ $fail = 0 ] && echo PASS || { echo FAIL; exit 1; }
