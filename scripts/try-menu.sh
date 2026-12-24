#!/bin/bash
# try-menu.sh <OpenRappter.app> : opens the real menu of a copy of the app, in an empty home, and chooses each line with
# real keys, one line at a time. Each must put something on the screen. (On 24 December 2026 all of them did nothing,
# although every other test passed.) About 8 seconds a line; menus of two copies would close each other.
# A menu takes the keyboard, so each line waits until nobody has touched this Mac for a minute.
set -u
idle() { ioreg -c IOHIDSystem -d 4 -r | awk '/"HIDIdleTime"/{printf "%d\n",$NF/1000000000; exit}'; }
APP=${1:?which app}; BAD=0
for line in "Chat" "Waiting cards" "Your helpers" "Tidy up" "Record" "Name me…" "About OpenRappter"; do
  while [ "$(idle)" -lt 60 ]; do sleep 5; done
  H=$(mktemp -d); mkdir -p "$H/.openrappter/onboarding"; echo opened > "$H/.openrappter/opened"; echo 1 > "$H/.openrappter/onboarding/welcomed"
  env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$H" TMPDIR="${TMPDIR:-/tmp}" USER="$USER" LANG=en_US.UTF-8 OPENRAPPTER_LAN_ALONE=1 OPENRAPPTER_NO_SIDE_EFFECTS=1 \
    OPENRAPPTER_MENU_DO="$line" "$APP/Contents/MacOS/openrappter" > "$H/out" 2>/dev/null & P=$!
  for _ in $(seq 1 40); do kill -0 $P 2>/dev/null || break; [ "$(idle)" -lt 3 ] && { echo "someone is back at the Mac: stopped"; kill $P; rm -rf "$H"; exit 2; }; sleep 0.5; done; kill $P 2>/dev/null; wait $P 2>/dev/null
  if [ "$line" = Chat ]; then want='chat shown'; else want='card shown'; fi
  if grep '^after the menu' "$H/out" | grep -q "$want"; then echo "works: $line"; else echo "NOTHING HAPPENS: $line"; BAD=1; fi
  rm -rf "$H"
done
exit $BAD
