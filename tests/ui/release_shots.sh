#!/bin/bash
# Release-build, window-only proofs of the chat window (UI-SPEC states). HOME is redirected; the mind is a fake on a
# free port; the window is shown without taking focus and captured by its own id (screencapture -l), never the screen.
# Usage: release_shots.sh <release openrappter> <packs dir> <out dir>
set -u
# Owner rule (2026-12-11 night): this opens a real window. Never run it unless the owner is around and asked for it.
[ "${OPENRAPPTER_UI_PROOFS_OK:-}" = 1 ] || { echo "Paused: set OPENRAPPTER_UI_PROOFS_OK=1 only when the owner is present."; exit 2; }
BIN=$(cd "$(dirname "$1")" && pwd)/$(basename "$1"); PACKS=$(cd "$2" && pwd); OUT=$3; mkdir -p "$OUT"
ROOT=$(cd "$(dirname "$0")/../.." && pwd); FAKE="$ROOT/tests/signin/fake_brainstem.py"
shot() {   # name, js, wait-seconds, seed-inbox(0/1), dark(0/1)
  local name=$1 js=$2 wait=$3 seed=$4 dark=${5:-0} H="$ROOT/target/ui-shot-$1-$$"
  rm -rf "$H"; mkdir -p "$H/.openrappter/record" "$H/work"
  printf -- "- call landlord (Mon)\n- pay rent (Tue)\n- dentist (Tue)\n- file taxes (Thu)\n- groceries\n" > "$H/work/todo.md"
  if [ "$seed" = 1 ]; then
    printf "Hi Sam,\n\nRent is on its way today. Thanks for your patience.\n" > "$H/work/reply-to-sam.md"
    echo "{\"time\":\"$(date +%Y-%m-%dT%H:%M:%S%z | sed 's/\(..\)$/:\1/')\",\"who\":\"Personal Twin\",\"what\":\"Email to your landlord\",\"kind\":\"draft\",\"undo\":\"\",\"refs\":[\"$H/work/reply-to-sam.md\"]}" > "$H/.openrappter/record/$(date +%Y-%m-%d).jsonl"
  fi
  FAKE_COPILOT=x python3 "$FAKE" "$H/fake" > "$H/port" & local FB=$!
  for _ in $(seq 50); do [ -s "$H/port" ] && break; sleep 0.1; done
  HOME="$H" OPENRAPPTER_PACKS="$PACKS" OPENRAPPTER_OWN_PORT=1 OPENRAPPTER_MIND="http://127.0.0.1:$(cat "$H/port")" \
    OPENRAPPTER_CHAT=1 OPENRAPPTER_WINDOW_IDS=1 OPENRAPPTER_CHAT_DO="${js//@H@/$H}" "$BIN" -AppleInterfaceStyle $([ "$dark" = 1 ] && echo Dark || echo Light) > "$H/out.txt" 2>&1 & local APP=$!
  for _ in $(seq 100); do grep -q "chat window:" "$H/out.txt" && break; sleep 0.1; done
  sleep "$wait"
  local ID; ID=$(grep -m1 "chat window:" "$H/out.txt" | awk '{print $3}')
  [ -n "$ID" ] && screencapture -x -o -l "$ID" "$OUT/release-$name.png" && echo "PROOF $OUT/release-$name.png (window $ID)" || echo "NO PROOF $name"
  kill $APP $FB 2>/dev/null; wait $APP 2>/dev/null; rm -rf "$H"
}
ASK="document.getElementById('words').value='plan my week from @H@/work/todo.md';document.getElementById('ask').requestSubmit();"
shot 1-first-run "" 5 0
shot 2-answer-card "$ASK" 12 0
shot 3-background-job "$ASK setTimeout(function(){var b=document.querySelector('.next button.primary'); b&&b.click();},6000);" 12 0
shot 4-inbox "setTimeout(function(){document.getElementById('inboxBtn').click();},500);" 6 1
shot 5-dark-answer "$ASK" 12 1 1
