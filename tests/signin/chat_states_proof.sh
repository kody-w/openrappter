#!/bin/bash
# Release-build window proofs of the chat window's four states, driven only through the page (DOM clicks and the
# bridge), never the OS pointer or keyboard; the window is never made key. HOME is redirected; no real sign-in.
# Usage: chat_states_proof.sh <release openrappter> <out dir>   -> release-{first-run,answer,background,inbox}.png
set -u
BIN=$(cd "$(dirname "$1")" && pwd)/$(basename "$1"); OUT=$2; mkdir -p "$OUT"
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/../.." && pwd)
shot() { # name, seconds, js
  local H="$ROOT/target/states-$1-$$"; rm -rf "$H"; mkdir -p "$H/.openrappter/onboarding"
  printf 'call the plumber about the leak\nbook vet for Rex friday\nbuy printer ink\n' > "$H/todo.txt"
  [ "$1" = inbox ] && python3 - "$H" <<'PY'
import json, os, sys, datetime
h = sys.argv[1]; now = datetime.datetime.now().astimezone(); d = os.path.join(h, ".openrappter", "record"); os.makedirs(d, exist_ok=True)
f = os.path.join(h, "plan-friday.md"); open(f, "w").write("Plan for Friday\n- call the plumber\n- book the vet\n")
open(os.path.join(d, now.strftime("%Y-%m-%d") + ".jsonl"), "a").write(json.dumps({"time": now.isoformat(timespec="seconds"), "who": "Plans", "what": "Plan for Friday", "kind": "pack", "undo": "", "refs": [f]}) + "\n")
PY
  ( cd "$H" && HOME="$H" OPENRAPPTER_OWN_PORT=1 OPENRAPPTER_MIND="http://127.0.0.1:1" OPENRAPPTER_CHAT=1 OPENRAPPTER_WINDOW_IDS=1 \
      OPENRAPPTER_CHAT_DO="$3" exec "$BIN" > "$H/out.txt" 2>&1 ) & local APP=$!
  for _ in $(seq 100); do grep -q "chat window:" "$H/out.txt" 2>/dev/null && break; sleep 0.1; done
  sleep "$2"
  local ID; ID=$(grep -m1 "chat window:" "$H/out.txt" | awk '{print $3}')
  [ -n "$ID" ] && screencapture -x -o -l "$ID" "$OUT/release-$1.png"
  kill $APP 2>/dev/null; wait $APP 2>/dev/null; rm -rf "$H"
  [ -s "$OUT/release-$1.png" ] && echo "PROOF $OUT/release-$1.png (window $ID)" || echo "NO PROOF $1"
}
ask() { echo "var w=document.getElementById('words'); w.value='$1'; document.getElementById('ask').requestSubmit();"; }
shot first-run 5 ""
shot answer 25 "$(ask 'plan my day from todo.txt')"
shot background 12 "$(ask 'later plan my day from todo.txt')"
shot inbox 6 "document.getElementById('inboxBtn').click();"
