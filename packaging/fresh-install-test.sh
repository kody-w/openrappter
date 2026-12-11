#!/bin/bash
# Fresh-install test with HOME redirected to an empty folder: install from the .dmg, open the app, wait for the
# starter-pack picker and the first answer, screenshot only the app's window (by its window id), uninstall.
#   packaging/fresh-install-test.sh <dmg> [pack, default dev] [results folder, default .scratch/fresh-<time>]
# The app is started directly (not with `open`), so it never takes focus; nothing touches the pointer.
set -euo pipefail
DMG=$(cd "$(dirname "$1")" && pwd)/$(basename "$1"); PACK=${2:-dev}
HERE=$(cd "$(dirname "$0")" && pwd); R=${3:-$HERE/../.scratch/fresh-$(date +%Y%m%d-%H%M%S)}
mkdir -p "$R/home"; R=$(cd "$R" && pwd); H="$R/home"; APP="$H/Applications/OpenRappter Pack.app"
now() { python3 -c 'import time;print(f"{time.time():.3f}")'; }
T0=$(now)
HOME="$H" PACK_DMG="$DMG" PACK_OPEN=0 bash "$HERE/install.sh" > "$R/install.log" 2>&1
T1=$(now)
HOME="$H" OPENRAPPTER_PACK_WINDOW_FILE="$R/window-id" "$APP/Contents/MacOS/openrappter-pack" --try "$PACK" > "$R/app.log" 2>&1 &
PID=$!
LOG="$H/.openrappter/pack/firstrun.log"; SHOT_P=""
for _ in $(seq 1 600); do
  if [ -z "$SHOT_P" ] && grep -q picker "$LOG" 2>/dev/null && [ -s "$R/window-id" ]; then
    screencapture -x -o -l"$(cat "$R/window-id")" "$R/1-picker.png"; SHOT_P=1; fi
  grep -q answer "$LOG" 2>/dev/null && break; sleep 0.1
done
sleep 0.5; screencapture -x -o -l"$(cat "$R/window-id")" "$R/2-first-answer.png"
kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true
cp "$LOG" "$R/firstrun.log"; LOG="$R/firstrun.log"
HOME="$H" PACK_APPS="$H/Applications" PACK_YES=1 bash "$HERE/uninstall.sh" --data > "$R/uninstall.log" 2>&1
LEFT=$( [ -e "$APP" ] && echo app-still-there || echo clean )
python3 - "$T0" "$T1" "$LOG" "$R" "$PACK" "$LEFT" <<'PY'
import json, sys
t0, t1, log, r, pack, left = float(sys.argv[1]), float(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6]
m = {}
for line in open(log):
    t, k = line.split(); m.setdefault(k, float(t))
out = {"pack": pack, "install_s": round(t1 - t0, 2), "install_to_picker_s": round(m["picker"] - t0, 2),
       "install_to_first_answer_s": round(m["answer"] - t0, 2), "launch_to_first_answer_s": round(m["answer"] - t1, 2),
       "picker_reached": "picker" in m, "after_uninstall": left}
json.dump(out, open(f"{r}/timings.json", "w"), indent=1); print(json.dumps(out))
PY
