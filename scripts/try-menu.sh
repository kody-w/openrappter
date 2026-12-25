#!/bin/bash
# try-menu.sh <OpenRappter.app or its program> [a line's first words] : opens the dino's real menu, in an empty home, and
# chooses each line with real keys, one line at a time. Each must do what stands for it below; a line without a rule fails,
# so nobody adds one that is never tried. (On 24 December 2026 all of them did nothing, although every other test passed.)
# On a computer nobody sits at (CI) the menu is opened by a real right click; here the pointer stays the person's.
# About 8 seconds a line; menus of two copies would close each other. A menu takes the keyboard, so on a person's Mac each
# line waits until nobody has touched it for a minute. Nothing is really opened outside of it (OPENRAPPTER_NO_SIDE_EFFECTS).
set -u
APP=${1:?which app}; ONLY=${2:-}; BAD=0; [ -d "$APP" ] && APP="$APP/Contents/MacOS/openrappter"
idle() { ioreg -c IOHIDSystem -d 4 -r | awk '/"HIDIdleTime"/{printf "%d\n",$NF/1000000000; exit}'; }
alone() { [ -n "${CI:-}" ] || [ "$(idle)" -ge "$1" ]; }
run() {   # run <line> <file for what it says>: an empty home that was opened before
  H=$(mktemp -d); mkdir -p "$H/.openrappter/onboarding"; echo opened > "$H/.openrappter/opened"; echo 1 > "$H/.openrappter/onboarding/welcomed"
  env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$H" TMPDIR="${TMPDIR:-/tmp}" USER="${USER:-}" LANG=en_US.UTF-8 OPENRAPPTER_LAN_ALONE=1 OPENRAPPTER_NO_SIDE_EFFECTS=1 \
    ${CI:+OPENRAPPTER_MENU_MOUSE=1} OPENRAPPTER_MENU_DO="$1" "$APP" > "$H/out" 2>&1 & P=$!
  for _ in $(seq 1 40); do kill -0 $P 2>/dev/null || break; alone 3 || { echo "someone is back at the Mac: stopped"; kill $P; rm -rf "$H"; exit 2; }; sleep 0.5; done
  kill $P 2>/dev/null; wait $P 2>/dev/null
}
run '?'; MENU=$(sed -n 's/^line: //p' "$H/out"); rm -rf "$H"
[ "$(echo "$MENU" | grep -c .)" -ge 12 ] || { echo "NO: the menu told only these lines: $MENU"; exit 1; }
while IFS= read -r line; do
  case "$line" in "$ONLY"*) ;; *) continue ;; esac
  kept=""
  case "$line" in
    Chat*) want='^after the menu: chat shown' ;;
    "Waiting cards"|"Your helpers"|"Tidy up"|Record|"Name me…"|"About "*) want='^after the menu: .*card shown' ;;
    "Record as a table") want='would have opened the table .*record.csv' ;;
    "What I remember about you") want='would have opened .* in TextEdit' ;;
    "Morning check-in") want='^after the menu: check-in on' ;;
    "Let cards pop up again") want='^after the menu: cards pop up' ;;
    "Turn on access…"|"Finish setting up") want='^after the menu: setup shown' ;;
    "Summon from RAR…") want='would have opened https://.*/distros.html' ;;
    "Quit "*) want='^menu: open with'; kept=closed ;;   # gone by itself, and written down that the person did it
    *) echo "NO RULE: $line (say in scripts/try-menu.sh what it does)"; BAD=1; continue ;;
  esac
  until alone 60; do sleep 5; done
  run "$line"
  if grep -q "$want" "$H/out" && { [ -z "$kept" ] || { [ -e "$H/.openrappter/$kept" ] && ! grep -q '^after the menu' "$H/out"; }; }; then echo "works: $line"
  else echo "NOTHING HAPPENS: $line"; sed 's/^/    /' "$H/out" | tail -12; BAD=1; fi
  rm -rf "$H"
done <<< "$MENU"
[ -n "$ONLY" ] && exit $BAD
# What comes by itself is shown, and the keyboard stays with the program the person is in. A line of the menu may take it:
# that shows that this look would see it.
until alone 60; do sleep 5; done
run Chat; grep -q 'would have taken the keyboard' "$H/out" || { echo "NO: Chat did not take the keyboard, so this check sees nothing"; BAD=1; }; rm -rf "$H"
# At first nothing shows by itself (src/quiet.rs); after "Let cards pop up again" a page does.
for quiet in true false; do
  H=$(mktemp -d); mkdir -p "$H/.openrappter/onboarding"; echo opened > "$H/.openrappter/opened"; echo 1 > "$H/.openrappter/onboarding/welcomed"
  [ $quiet = false ] && echo '{"quiet":false,"in_row":0}' > "$H/.openrappter/quiet.json"
  E=(env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$H" TMPDIR="${TMPDIR:-/tmp}" USER="${USER:-}" LANG=en_US.UTF-8 OPENRAPPTER_LAN_ALONE=1 OPENRAPPTER_NO_SIDE_EFFECTS=1 OPENRAPPTER_WINDOW_IDS=1)
  "${E[@]}" "$APP" > "$H/out" 2>&1 & P=$!
  sleep 4; echo '<!doctype html><title>Tide</title><p>High at 9.' > "$H/tide.html"; "${E[@]}" "$APP" --show "$H/tide.html" > /dev/null 2>&1
  for _ in $(seq 1 16); do grep -q 'shown=true' "$H/out" && break; alone 3 || { echo "someone is back at the Mac: stopped"; kill $P; rm -rf "$H"; exit 2; }; sleep 0.5; done
  sleep 1; kill $P 2>/dev/null; wait $P 2>/dev/null; shown=no; grep -q 'shown=true' "$H/out" && shown=yes
  if grep -q 'taken the keyboard' "$H/out"; then echo "IT TAKES THE KEYBOARD: a page that comes by itself"; BAD=1
  elif [ $quiet = true ] && [ $shown = no ] && grep -q '^windows:' "$H/out"; then echo "waits for a click: a page that comes by itself"
  elif [ $quiet = false ] && [ $shown = yes ]; then echo "leaves the keyboard alone: a page that comes by itself"
  else echo "NO: a page that comes by itself, quiet $quiet, shown $shown"; tail -4 "$H/out"; BAD=1; fi
  # What shows by itself is counted, and what waits is not (src/spoke_first.rs).
  n=$(cat "$H"/.openrappter/record/*.jsonl 2>/dev/null | grep -c '"kind":"unasked"'); [ $shown = yes ] && want=1 || want=0
  [ "$n" = "$want" ] || { echo "MISCOUNTED: $n written down as shown by itself, $want seen"; BAD=1; }
  rm -rf "$H"
done
exit $BAD
