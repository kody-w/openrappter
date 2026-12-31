#!/bin/bash
# Proof that the processor guard really switches the app off: a front door (--serve) in a throwaway home, with the
# limit tuned below zero so every look is "hot". It must set its sign-in file aside (.off) and quit by itself.
# Fails closed: the stand-in sign-in file carries its own label, so launchctl can never touch the real one,
# and the proof refuses to run unless HOME is the throwaway folder.
set -u
cd "$(dirname "$0")/.."
BIN="${BIN:-./target/release/openrappter}"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
LA="$T/Library/LaunchAgents"; mkdir -p "$LA" "$T/.openrappter/needs"
PL="$LA/com.airaptr.openrappter.plist"
cat > "$PL" <<P
<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Label</key><string>com.airaptr.openrappter.proof-stand-in-$$</string></dict></plist>
P
grep -q "proof-stand-in-$$" "$PL" || { echo "FAIL stand-in not confirmed"; exit 1; }
case "$T" in "$HOME"*) echo "FAIL throwaway folder is inside the real home"; exit 1;; esac
START=$(date +%s)
HOME="$T" OPENRAPPTER_MIND=http://127.0.0.1:9 OPENRAPPTER_CPU_LIMIT=-1 OPENRAPPTER_CPU_EVERY=1 "$BIN" --serve --box "$T/.openrappter/needs" >/dev/null 2>&1 &
P=$!
for _ in $(seq 1 30); do kill -0 "$P" 2>/dev/null || break; sleep 1; done
if kill -0 "$P" 2>/dev/null; then kill "$P"; echo "FAIL still running after 30 s"; echo "GUARD 0 of 1"; exit 1; fi
wait "$P"; CODE=$?
SECS=$(( $(date +%s) - START ))
if [ "$CODE" = 0 ] && [ -f "$PL.off" ] && [ ! -f "$PL" ]; then echo "PASS switched itself off in ${SECS}s, sign-in file set aside"; echo "GUARD 1 of 1"
else echo "FAIL exit $CODE, off=$( [ -f "$PL.off" ] && echo yes || echo no)"; echo "GUARD 0 of 1"; exit 1; fi
