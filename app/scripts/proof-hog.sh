#!/bin/sh
# Hog proof on a throwaway: a fake Brainstem that burns power, in a temporary home on a free port. Tidy should list it
# as working hard; switch it off; undo; check it answers again. Never touches a real Brainstem or a Mac service.
# Usage: scripts/proof-hog.sh [port]
set -e
BIN="$(cd "$(dirname "$0")/.." && pwd)/target/release/openrappter"
PORT="${1:-7391}"
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then echo "port $PORT is in use; pick another"; exit 1; fi
HOME_T="$(mktemp -d "${TMPDIR:-/tmp}/openrappter-hog.XXXXXX")"; STEM="$HOME_T/stem"; mkdir -p "$STEM"
cat > "$STEM/hog.py" <<'PY'
import json, os, sys, threading, http.server
def burn():
    while True: pass
threading.Thread(target=burn, daemon=True).start()
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        b = json.dumps({"status": "ok", "agents": [], "brainstem_dir": os.getcwd()}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
PY
(cd "$STEM" && nohup python3 hog.py "$PORT" >/dev/null 2>&1 &)
for i in 1 2 3 4 5 6 7 8 9 10; do curl -s "http://127.0.0.1:$PORT/health" >/dev/null && break; sleep 0.5; done
PID=$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t); echo "throwaway pid $PID on port $PORT in $STEM"
sleep 3
export HOME="$HOME_T"
echo "--- tidy list"; "$BIN" --tidy | tee "$HOME_T/list.txt"
grep "copy-$PORT" "$HOME_T/list.txt" | grep -q "power" && echo "listed as working hard: PASS" || { echo "not listed as a hog: FAIL"; kill "$PID"; exit 1; }
echo "--- apply"; "$BIN" --tidy --apply "copy-$PORT"
kill -0 "$PID" 2>/dev/null && { echo "still running: FAIL"; exit 1; } || echo "stopped: PASS"
echo "--- undo"; "$BIN" --tidy --undo "copy-$PORT"
curl -s "http://127.0.0.1:$PORT/health" && echo && echo "answers again: PASS"
NEW=$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t); echo "new pid $NEW, started from $(lsof -a -p "$NEW" -d cwd -Fn | grep ^n | cut -c2-)"
echo "--- record"; cat "$HOME_T"/.openrappter/record/*.jsonl
kill "$NEW"; echo "cleaned up"
