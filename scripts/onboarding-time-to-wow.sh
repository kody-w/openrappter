#!/bin/sh
# Time to the first wow on a fresh install: a throwaway home folder, the built program, and a person's pace
# (reading, two taps, giving it a file, watching the preview). Prints the seconds from the local log.
# Usage: scripts/onboarding-time-to-wow.sh [path/to/openrappter] [work folder]
set -eu
BIN=${1:-target/release/openrappter}
WORK=${2:-$PWD/onboarding-run}
FAST=${FAST:-}   # set FAST=1 to skip the person's pauses (machine time only)
rm -rf "$WORK"; mkdir -p "$WORK/home"
H="$WORK/home"
pause() { [ -n "$FAST" ] || sleep "$1"; }
step() { HOME="$H" USERPROFILE="$H" OPENRAPPTER_HOME="$H/.openrappter" OPENRAPPTER_OWN_PORT=9 "$BIN" --welcome "$@"; }

cat > "$WORK/cart.js" <<'EOF'
function cartTotal(items) {
  let total = 0;
  for (let i = 0; i <= items.length; i++) {
    total += items[i].price * items[i].qty;
  }
  return total;
}
EOF

step                                                    # first launch: the welcome
pause 15                                                # reading it
pause 3; pause 3                                        # two taps
step pick code claude-code --file "$WORK/cart.js"       # and the file they're working on
pause 8                                                 # reading the recommendation
step watch code-crew                                    # watch it first
pause 20                                                # the 20-second preview
step hatch code-crew                                    # hatch: first task on their file
pause 8                                                 # the run plays, then "You vs one helper"
step stats
