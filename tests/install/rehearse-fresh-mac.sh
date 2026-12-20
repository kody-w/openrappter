#!/bin/bash
# Rehearse an install on a fresh Mac, on this Mac, without touching it.
#   tests/install/rehearse-fresh-mac.sh [installer]      (default: this repo's install.sh; or a URL)
# macOS sandbox (sandbox-exec): /opt/homebrew and /usr/local cannot be read (no Homebrew, no Node.js), HOME is an empty
# folder, PATH is bare, and every write outside the rehearsal folder is denied, so whatever the installer tries, nothing
# on this Mac changes. Then the new install is started on a spare port and asked one question when OPENRAPPTER_REHEARSE_TOKEN
# holds a Copilot GitHub token (the person's sign-in; without it the rehearsal stops at "signed out", which is correct).
# Found on its first runs (2026-12-20): --dry-run installed for real; no Homebrew stopped the install; the downloaded
# Node.js was lost when the git install backed up ~/.openrappter.
set -u
[ "$(uname -s)" = Darwin ] || { echo "macOS only (Linux has tests/install/run-docker-tests.sh)"; exit 2; }
SRC="${1:-$(cd "$(dirname "$0")/../.." && pwd)/install.sh}"
W=$(cd "$(mktemp -d)" && pwd -P); mkdir -p "$W/fresh-home" "$W/tmp" "$W/npm"
if [[ "$SRC" == http* ]]; then curl -fsSL "$SRC" -o "$W/install.sh" || exit 1; else cp "$SRC" "$W/install.sh"; fi
VF=$(cd "$(getconf DARWIN_USER_TEMP_DIR)" && pwd -P)
P="(version 1)(allow default)(deny file-read* (subpath \"/opt/homebrew\") (subpath \"/usr/local\"))(deny file-write*)(allow file-write* (subpath \"$W\") (subpath \"/dev\") (subpath \"$VF\"))"
probe=$(sandbox-exec -p "$P" /bin/sh -c 'touch /opt/.rehearse-probe 2>/dev/null && echo leak')
[ -z "$probe" ] || { rm -f /opt/.rehearse-probe; echo "sandbox not enforced: refusing"; exit 77; }
run() { (cd "$W" && sandbox-exec -p "$P" env -i HOME="$W/fresh-home" PATH="$W/fresh-home/.local/bin:$(ls -d "$W"/fresh-home/.openrappter/tools/node-*/bin 2>/dev/null | head -1):/usr/bin:/bin:/usr/sbin:/sbin" \
  TMPDIR="$W/tmp/" NPM_CONFIG_PREFIX="$W/npm" OPENRAPPTER_PORT=18890 TERM=dumb "$@"); }
echo "== rehearsal folder: $W"
run bash "$W/install.sh" --no-prompt --no-onboard > "$W/install.log" 2>&1; rc=$?
sed 's/\x1b\[[0-9;]*m//g' "$W/install.log" | grep -E "Node.js v|installed successfully|✗|Homebrew|Kept" | sed 's/^/   /'
[ $rc = 0 ] || { echo "FAIL: the installer exited $rc (full log: $W/install.log)"; exit 1; }
[ -x "$W/fresh-home/.local/bin/openrappter" ] || { echo "FAIL: no openrappter command after install"; exit 1; }
if [ -n "${OPENRAPPTER_REHEARSE_TOKEN:-}" ]; then
  out=$(run env COPILOT_GITHUB_TOKEN="$OPENRAPPTER_REHEARSE_TOKEN" "$W/fresh-home/.local/bin/openrappter" --task "Reply with exactly the words: hatched on a fresh Mac" 2>&1 | sed 's/\x1b\[[0-9;]*m//g')
  lsof -nP -tiTCP:18890 -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null
  grep -q "hatched on a fresh Mac" <<< "$out" || { echo "FAIL: the new install did not answer"; echo "$out" | tail -3; exit 1; }
  echo "PASS: installed on a simulated fresh Mac and answered a real question"
else
  echo "PASS: installed on a simulated fresh Mac (set OPENRAPPTER_REHEARSE_TOKEN to also ask it a question)"
fi
