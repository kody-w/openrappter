#!/bin/bash
# Start the built menu bar app on a Mac nobody uses, and see that it brings up a gateway that answers.
#   tests/mac/app-starts.sh <OpenRappter.app> <typescript folder, built>
# For a throwaway machine such as a CI runner only: the app uses the real home folder and registers itself to open at login.
set -u
[ "$(uname -s)" = Darwin ] || { echo "macOS only"; exit 2; }
[ -n "${CI:-}" ] || { echo "This changes the Mac it runs on. Set CI=1 on one that is thrown away afterwards."; exit 2; }
app=${1:?which .app}/Contents/MacOS/OpenRappterBar
port=18790
healthy() { curl -fsS -m 3 "http://127.0.0.1:$port/health" 2>/dev/null | grep -Eq '"status": *"ok"'; }
healthy && { echo "FAIL: something answers on port $port before the app was started"; exit 1; }

OPENRAPPTER_PATH=${2:?which typescript folder} "$app" > /tmp/openrappter-bar.log 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null; lsof -nP -tiTCP:$port -sTCP:LISTEN | xargs kill 2>/dev/null' EXIT
fail() { echo "FAIL: $1"; echo "-- what the app said"; tail -40 /tmp/openrappter-bar.log; cat ~/.openrappter/crash.log 2>/dev/null; exit 1; }

for _ in $(seq 60); do
  kill -0 $pid 2>/dev/null || fail "the app ended by itself"
  healthy && break
  sleep 1
done
healthy || fail "no gateway answered within a minute of starting the app"
sleep 20 # Past the first connection and a heartbeat: what crashes there is caught too.
kill -0 $pid 2>/dev/null || fail "the app ended soon after its gateway came up"
healthy || fail "the gateway stopped answering"
echo "PASS: the app runs, and the gateway it started answers"
