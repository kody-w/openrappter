#!/bin/bash
# Safety (release-prep): with OPENRAPPTER_TEST / NO_SIDE_EFFECTS / a redirected HOME, nothing may contact the
# person's Brainstem ports 18790, 7071 or 7181, with or without OPENRAPPTER_MIND. A macOS sandbox profile is the
# tripwire: any connect() to those ports is refused by the kernel (no packet is sent) and the process is killed (137).
# Usage: no_default_ports_repro.sh <openrappter binary>
set -u
BIN=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
H=$(cd "$(dirname "$0")/../.." && pwd)/target/noports-$$; rm -rf "$H"; mkdir -p "$H"; fail=0
cat > "$H/trip.sb" <<'SB'
(version 1)
(allow default)
(deny network-outbound (remote ip "localhost:18790") (with send-signal SIGKILL))
(deny network-outbound (remote ip "localhost:7071") (with send-signal SIGKILL))
(deny network-outbound (remote ip "localhost:7181") (with send-signal SIGKILL))
SB
run() { # label, MIND, args...
  local label=$1 mind=$2; shift 2
  ( cd "$H" && env -u OPENRAPPTER_OWN_PORT -u OPENRAPPTER_FIND_PORTS -u OPENRAPPTER_ESTATE_PORTS HOME="$H" OPENRAPPTER_TEST=1 OPENRAPPTER_NO_SIDE_EFFECTS=1 \
      OPENRAPPTER_MIND="$mind" timeout 60 sandbox-exec -f "$H/trip.sb" "$BIN" "$@" > "$H/out" 2>&1 ); local rc=$?
  if [ $rc = 137 ]; then echo "FAIL $label: touched a person's Brainstem port"; fail=1
  elif grep -q "sandbox_apply" "$H/out"; then echo "FAIL $label: tripwire not applied (sandbox-exec refused; nothing was checked)"; fail=1
  else echo "ok   $label (rc=$rc)"; fi
}
for mind in "" "http://127.0.0.1:1"; do
  m=${mind:-none}
  run "--say  mind=$m" "$mind" --say "write me a short poem about rivers"
  run "login  mind=$m" "$mind" login
  run "--next-job mind=$m" "$mind" --next-job
  run "--estate mind=$m" "$mind" --estate
  run "--find mind=$m" "$mind" --find
  run "--knock mind=$m" "$mind" --knock
done
rm -rf "$H"; [ $fail = 0 ] && echo PASS || echo FAIL; exit $fail
