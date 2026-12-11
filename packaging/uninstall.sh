#!/bin/bash
# Removes OpenRappter Pack.
#   uninstall.sh            the app only; your Brainstems and notes (~/.openrappter) stay
#   uninstall.sh --data     also the Pack's own files (~/.openrappter/pack) and the rooms the starter packs made,
#                           after listing them and asking (PACK_YES=1 skips the question); other Brainstems stay
#   PACK_APPS=<folder>      where the app was put (default: looks in ~/Applications and /Applications)
set -euo pipefail
NAME="OpenRappter Pack"
for d in ${PACK_APPS:-"$HOME/Applications" /Applications}; do
  if [ -d "$d/$NAME.app" ]; then
    PID=$(pgrep -f "$d/$NAME.app/Contents/MacOS/openrappter-pack" || true)
    [ -n "$PID" ] && kill $PID
    rm -rf "$d/$NAME.app" && echo "Removed $d/$NAME.app"
  fi
done
if [ "${1:-}" = "--data" ]; then
  H=${OPENRAPPTER_HOME:-$HOME/.openrappter}; S="$H/synapse"
  # Only the rooms the starter packs made (listed in synapse/packs/<pack>.json) and their books; other Brainstems stay.
  LIST=$( { [ -d "$H/pack" ] && echo "$H/pack"; [ -d "$S/packs" ] && /usr/bin/python3 - "$S" <<'PY'
import glob, json, os, sys
s = sys.argv[1]
for f in glob.glob(os.path.join(s, "packs", "*.json")):
    if f.endswith(".first-run.json"): continue
    for g in json.load(open(f)).get("rooms", {}).values():
        for p in (os.path.join(s, "homes", g), os.path.join(s, "synapse", "books", g + ".json")):
            if os.path.exists(p): print(p)
PY
  [ -d "$S/packs" ] && echo "$S/packs"; } || true)
  if [ -z "$LIST" ]; then echo "No Pack data found."; else
    echo "This also deletes:"; echo "$LIST" | sed 's/^/  /'
    if [ "${PACK_YES:-}" = 1 ]; then a=y; else read -r -p "Delete these? [y/N] " a </dev/tty; fi
    if [ "$a" = y ]; then echo "$LIST" | while IFS= read -r p; do rm -rf "$p"; done; echo "Deleted."; fi
  fi
fi
echo "Done."
