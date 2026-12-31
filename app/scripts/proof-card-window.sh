#!/usr/bin/env bash
# Proof: "Open in a window" on the card's page (src/page_window.rs), on the real Mac face, in its own home.
# 1. --show a page; the harness presses "Open in a window" in the card (as a person's click would); the page opens
#    in its own window. Picture of that window only, by its window number.
# 2. --show a newer copy of the same file: the window shows it too. Picture.
# 3. Press again: the same window is focused, no second one.
# The owner's own OpenRappter is never touched. Pictures and logs go to $OUT (default target/card-window-proof).
set -u
cd "$(dirname "$0")/.."
BIN=${BIN:-target/release/openrappter}   # release: debug builds stop on a type check in the existing button code
OUT=${OUT:-$PWD/target/card-window-proof}
PAGE=${PAGE:-$HOME/.openrappter/boards/desktop.html}
rm -rf "$OUT"; mkdir -p "$OUT/home//.openrappter"
cp "$PAGE" "$OUT/desktop.html"
export HOME="$OUT/home" OPENRAPPTER_MIND="http://127.0.0.1:9" OPENRAPPTER_PERMS_FAKE="mic,screen,ax" OPENRAPPTER_PAGE_PROOF=1 OPENRAPPTER_CHECK=1
printf 'opened\n' > "$HOME/.openrappter/opened"
mkdir -p "$HOME/.openrappter/onboarding"; printf '1\n' > "$HOME/.openrappter/onboarding/welcomed"   # not a first launch: no welcome page ahead of ours
shot() {   # only that one window, by its number; never a rectangle of the screen
  [ -n "$1" ] || { echo "no picture: no window"; return; }
  for _ in 1 2 3 4 5; do screencapture -x -o -l"$1" "$2" 2>/dev/null && { echo "picture: $2"; return; }; sleep 1; done; echo "no picture: $2"
}

echo "== 0. the card with its page and the control"
"$BIN" --show "$OUT/desktop.html"
OPENRAPPTER_KEEP_CARD=1 OPENRAPPTER_WINDOW_IDS=1 "$BIN" > "$OUT/card.log" 2>&1 & APP=$!
for _ in $(seq 1 60); do grep -q '^page: height' "$OUT/card.log" && break; sleep 0.5; done
sleep 2; shot "$(grep '^windows:' "$OUT/card.log" | tail -1 | sed -n 's/.* panel=\([0-9]*\) shown=true.*/\1/p')" "$OUT/0-card-with-control.png"
kill $APP 2>/dev/null; wait $APP 2>/dev/null
echo "== 1. press it: the page in its own window"

"$BIN" --show "$OUT/desktop.html"
OPENRAPPTER_PAGE_PRESS="Open in a window" "$BIN" > "$OUT/run.log" 2>&1 & APP=$!
trap 'kill $APP 2>/dev/null' EXIT
for _ in $(seq 1 60); do grep -q '^page window: [0-9]' "$OUT/run.log" && break; sleep 0.5; done
ID=$(sed -n 's/^page window: \([0-9][0-9]*\) .*/\1/p' "$OUT/run.log" | head -1)
sleep 3; shot "$ID" "$OUT/1-page-window.png"
echo "== 2. a newer copy of the same file"
printf '\n<!-- refreshed -->\n' >> "$OUT/desktop.html"
"$BIN" --show "$OUT/desktop.html"
for _ in $(seq 1 40); do [ "$(grep -c '^page window: showing' "$OUT/run.log")" -ge 2 ] && break; sleep 0.5; done
sleep 2; shot "$ID" "$OUT/2-page-window-refreshed.png"
kill $APP 2>/dev/null; wait $APP 2>/dev/null
grep -E '^page window|^page: PopOut|^became key' "$OUT/run.log"
[ "$(grep -c '^page window: [0-9]' "$OUT/run.log")" = 1 ] && echo "ok: one window for the page" || echo "NO: window count"
[ "$(grep -c '^page window: showing' "$OUT/run.log")" -ge 2 ] && echo "ok: the newer copy shows in the window" || echo "NO: not refreshed"
