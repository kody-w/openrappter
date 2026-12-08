#!/bin/bash
# How light the app is: start time of --version and of a local --say, and processor use of a running
# front door (--serve, in a throwaway folder) over a window. Prints "LIGHT N of M". Never :7071.
# Usage: scripts/measure-light.sh [seconds=60]
set -u
cd "$(dirname "$0")/.."
BIN="${BIN:-./target/release/openrappter}"
WIN="${1:-60}"
export OPENRAPPTER_MIND="${OPENRAPPTER_MIND:-http://127.0.0.1:7130}"
case "$OPENRAPPTER_MIND" in *:7071*) echo "never :7071"; exit 2;; esac
PASS=0; TOTAL=0
record() { TOTAL=$((TOTAL+1)); if [ "$2" = 1 ]; then PASS=$((PASS+1)); echo "PASS $1 ($3)"; else echo "FAIL $1 ($3)"; fi; }
ms() { python3 -c 'import subprocess,sys,time
t=time.time()
for _ in range(5): subprocess.run(sys.argv[1:],capture_output=True)
print(int((time.time()-t)*1000/5))' "$@"; }

V=$(ms "$BIN" --version); record "start: --version under 50 ms" $([ "$V" -lt 50 ] && echo 1 || echo 0) "${V} ms"
S=$(ms "$BIN" --say "remember that"); record "start: local --say under 150 ms" $([ "$S" -lt 150 ] && echo 1 || echo 0) "${S} ms"

T=$(mktemp -d); mkdir -p "$T/needs"
OPENRAPPTER_NO_CPU_GUARD=1 "$BIN" --serve --box "$T/needs" >/dev/null 2>&1 &
P=$!
sleep 3
cpu() { ps -o time= -p "$P" | awk -F'[:.]' '{ if (NF==3) print $1*60+$2+$3/100; else print $1*3600+$2*60+$3+$4/100 }'; }
A=$(cpu); sleep "$WIN"; B=$(cpu)
RSS=$(ps -o rss= -p "$P" | tr -d ' ')
kill "$P" 2>/dev/null; wait "$P" 2>/dev/null; rm -rf "$T"
PCT=$(python3 -c "print(round(($B-$A)/$WIN*100,2))")
record "idle: under 1% of a core over ${WIN}s" $(python3 -c "print(1 if $PCT < 1 else 0)") "${PCT}%"
record "idle: memory under 40 MB" $([ "${RSS:-999999}" -lt 40960 ] && echo 1 || echo 0) "$((RSS/1024)) MB"
echo "LIGHT $PASS of $TOTAL"
