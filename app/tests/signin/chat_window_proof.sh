#!/bin/bash
# Release-build proof of the chat window bridge: a fake unsigned Brainstem (random free port), HOME redirected, one
# finished item in the inbox. The page clicks Sign in and opens the inbox; only the app's own window is captured.
# Usage: chat_window_proof.sh <release openrappter> <out.png>
set -u
BIN=$(cd "$(dirname "$1")" && pwd)/$(basename "$1"); OUT=$2
HERE=$(cd "$(dirname "$0")" && pwd)
H=$(cd "$HERE/../.." && pwd)/target/chat-proof-$$; rm -rf "$H"; mkdir -p "$H/.openrappter/onboarding"
python3 - "$H" <<'PY'
import json, os, sys, datetime
h = sys.argv[1]; now = datetime.datetime.now().astimezone(); d = os.path.join(h, ".openrappter", "record"); os.makedirs(d, exist_ok=True)
f = os.path.join(h, "plan-friday.md"); open(f, "w").write("Plan for Friday\n- call the plumber\n- book the vet\n")
open(os.path.join(d, now.strftime("%Y-%m-%d") + ".jsonl"), "a").write(json.dumps({"time": now.isoformat(timespec="seconds"), "who": "Plans", "what": "Plan for Friday", "kind": "pack", "undo": "", "refs": [f]}) + "\n")
PY
FAKE_COPILOT=x python3 "$HERE/fake_brainstem.py" "$H/other-brainstem" > "$H/port" & FB=$!
for _ in $(seq 50); do [ -s "$H/port" ] && break; sleep 0.1; done
JS="document.querySelector('.signin button').click(); setTimeout(function(){ document.getElementById('inboxBtn').click(); }, 1500);"
HOME="$H" OPENRAPPTER_OWN_PORT=1 OPENRAPPTER_MIND="http://127.0.0.1:$(cat "$H/port")" OPENRAPPTER_CHAT=1 OPENRAPPTER_WINDOW_IDS=1 \
  OPENRAPPTER_CHAT_DO="$JS" "$BIN" > "$H/out.txt" 2>&1 & APP=$!
for _ in $(seq 100); do grep -q "chat window:" "$H/out.txt" && break; sleep 0.1; done
sleep 8
ID=$(grep -m1 "chat window:" "$H/out.txt" | awk '{print $3}')
[ -n "$ID" ] && screencapture -x -o -l "$ID" "$OUT"
kill $APP $FB 2>/dev/null; wait $APP 2>/dev/null
cat "$H/out.txt" | head -5; rm -rf "$H"
[ -s "$OUT" ] && echo "PROOF $OUT (window $ID)" || { echo "NO PROOF"; exit 1; }
