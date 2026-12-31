#!/bin/bash
# `raptr window` for real, on a computer of its own (a build machine): it packs this window, offers it on this computer, puts it in the
# place of an older one, and looks whether it runs and is joined to the gateway. The package has to be built (typescript/dist).
set -euo pipefail
[ -n "${CI:-}" ] || { echo "It installs into the home of whoever runs it: only on a build machine." >&2; exit 1; }
cd "$(dirname "$0")/.."; T=$(mktemp -d); REPO=$(cd .. && pwd)
V=$(python3 scripts/set-version.py || python scripts/set-version.py)
bash scripts/pack-window.sh "$T/out"
native() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else echo "$1"; fi; }
PORT=18777; node -e 'const fs=require("fs"),path=require("path");require("http").createServer((q,r)=>{const f=path.join(process.argv[1],path.basename(q.url));fs.existsSync(f)?fs.createReadStream(f).pipe(r):r.writeHead(404).end()}).listen(+process.argv[2],"127.0.0.1")' "$(native "$T/out")" $PORT &
SERVE=$!; trap 'kill $SERVE 2>/dev/null || true' EXIT
mkdir -p "$T/apps"
export OPENRAPPTER_WINDOW_FROM="http://127.0.0.1:$PORT" OPENRAPPTER_APPS_DIR; OPENRAPPTER_APPS_DIR=$(native "$T/apps")
if [ "$(uname -s)" = Darwin ]; then
  mkdir -p "$T/apps/OpenRappter.app/Contents/MacOS"; PROGRAM="$T/apps/OpenRappter.app/Contents/MacOS/openrappter"
  printf '#!/bin/sh\necho openrappter 1.0.0\n' > "$PROGRAM"; chmod +x "$PROGRAM"
else PROGRAM="$T/apps/openrappter.exe"; echo old > "$PROGRAM"; fi
RAPTR=(node "$(native "$REPO/typescript/dist/index.js")")
"${RAPTR[@]}" window
"$PROGRAM" --version | grep -F "$V"
ls ~/.openrappter/backups | grep '^window-'
grep '"gateway": true' ~/.openrappter/settings.json
curl -sf http://127.0.0.1:18790/health | grep -q '"gateway":true'
# It stays open, and asks nothing twice.
sleep 8
if [ "$(uname -s)" = Darwin ]; then pgrep -f "$PROGRAM"; else tasklist //FI "IMAGENAME eq openrappter.exe" | grep -i openrappter; fi
# The resting gateway sees that it is open and for how long nobody was there, and leaves it alone while somebody may be.
node --input-type=module -e 'const w = await import(process.argv[1]); const p = { ...w.here(), version: "99.0.0" }; if (p.platform !== "win32") process.exit(); const t = Date.now(), seen = await w.look(p); console.log(seen, Date.now() - t, "ms"); if (seen.open !== true || /cannot be told/.test(seen.not ?? "")) process.exit(1); if ((await w.look({ ...p, apps: p.apps + "x" })).open !== false) process.exit(1)' "$(node -p 'require("url").pathToFileURL(process.argv[1]).href' "$(native "$REPO/typescript/dist/cli/window.js")")"
kill $SERVE; "${RAPTR[@]}" window | grep "is open"
"${RAPTR[@]}" gateway stop
echo "The window of $V was fetched, took the place of the old one, and runs."
