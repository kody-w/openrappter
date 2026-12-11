#!/bin/sh
# Run the pinned grail kernel in its own home on its own port. Never touches any other Brainstem
# (the grail's install.sh stops whatever holds :7071, so this script does not use the installer).
set -eu
# Keep the kernel's .env current: PORT always matches, keys new in .env.example are added, the person's own values stay.
sync_env() {
    [ -f "$SRC/.env.example" ] || return 0
    touch "$SRC/.env" && awk -v port="$PORT" '
        FILENAME == ARGV[1] { if ($0 ~ /^PORT=/) $0 = "PORT=" port; if ($0 ~ /^[A-Za-z_][A-Za-z0-9_]*=/) { k = $0; sub(/=.*/, "", k); have[k] = 1 } print; next }
        /^[A-Za-z_][A-Za-z0-9_]*=/ { k = $0; sub(/=.*/, "", k); if (!(k in have)) { if (k == "PORT") $0 = "PORT=" port; have[k] = 1; print } }
    ' "$SRC/.env" "$SRC/.env.example" > "$SRC/.env.new" && mv "$SRC/.env.new" "$SRC/.env"
}
HERE=$(cd "$(dirname "$0")" && pwd)
# Apple's placeholders open a dialog rather than run on a new Mac. Never let KeepAlive repeat it.
PYTHON=$(command -v python3 || true)
GIT=$(command -v git || true)
if [ -z "$PYTHON" ] || [ -z "$GIT" ] ||
   { { [ "$PYTHON" = /usr/bin/python3 ] || [ "$GIT" = /usr/bin/git ]; } && ! /usr/bin/xcode-select -p >/dev/null 2>&1; }; then
    echo "I need Apple's tools. Open OpenRappter and choose Install." >&2
    sleep 60
    exit 78
fi
BUILD=""
finish() {
    rc=$?
    trap - EXIT HUP INT TERM
    if [ -n "$BUILD" ]; then rm -rf "$BUILD"; fi
    case "$rc" in 0|129|130|143) ;; *) sleep 60 ;; esac
    exit "$rc"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
SHA=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["sha"])' "$HERE/kernel.json")
REPO=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["repo"])' "$HERE/kernel.json")
KHOME="${OPENRAPPTER_KERNEL_HOME:-$HOME/.openrappter/kernel}"
PORT="${OPENRAPPTER_KERNEL_PORT:-18790}"
mkdir -p "$KHOME"
export PIP_CACHE_DIR="$KHOME/pip-cache"
if [ ! -d "$KHOME/src/.git" ]; then git clone -q "$REPO" "$KHOME/src"; fi
git -C "$KHOME/src" cat-file -e "$SHA^{commit}" 2>/dev/null || git -C "$KHOME/src" fetch -q origin
git -C "$KHOME/src" checkout -q --detach "$SHA"
[ "$(git -C "$KHOME/src" rev-parse HEAD)" = "$SHA" ] || { echo "kernel pin mismatch" >&2; exit 2; }
SRC="$KHOME/src/rapp_brainstem"
VENV="$KHOME/env-$SHA"
if [ ! -f "$VENV/.ready" ] || ! "$VENV/bin/python" -m pip --version >/dev/null 2>&1; then
    mkdir -p "$KHOME/environments"
    BUILD=$(mktemp -d "$KHOME/environments/build.XXXXXX")
    python3 -m venv "$BUILD"
    "$BUILD/bin/python" -m pip install -q -r "$SRC/requirements.txt"
    touch "$BUILD/.ready"
    # Keep installed command shebangs valid: publish a link, never relocate the completed environment.
    LINK="$KHOME/.env-link-$$"
    ln -s "$BUILD" "$LINK"
    if [ -f "$VENV/.ready" ] && "$VENV/bin/python" -m pip --version >/dev/null 2>&1; then
        # Another start finished first (the app and the login service can start together): use its environment,
        # and let ours go now (the brainstem replaces this shell below, so no exit trap would).
        rm -f "$LINK"; rm -rf "$BUILD"; BUILD=""
    else
        # A real folder from an older version is set aside; a link is replaced in one atomic rename, so there is
        # never a moment with no environment, and a start that publishes at the same time is never set aside.
        if [ -d "$VENV" ] && [ ! -L "$VENV" ]; then mv "$VENV" "$VENV-incomplete-$$"; fi
        python3 -c 'import os,sys; os.replace(sys.argv[1], sys.argv[2])' "$LINK" "$VENV"
        BUILD=""
    fi
fi
# Leftovers from earlier starts. Kept: every build an environment link points to (any pin: an older version's
# kernel may still be running from it); every build under an hour old (another start may still be making it); and
# while a kernel of this home is running (its port answers), every build that works, since it might be using one.
# Gone: set-aside copies and builds that are none of those.
KREAL=$(cd "$KHOME" && pwd -P)
REFS=""
for E in "$KHOME"/env-*; do
    case "$E" in *-incomplete-*) continue ;; esac
    R=$(cd "$E" 2>/dev/null && pwd -P || true); [ -n "$R" ] && REFS="$REFS
$R"
done
BUSY=no
python3 -c 'import socket,sys; socket.create_connection(("127.0.0.1", int(sys.argv[1])), 1)' "$PORT" >/dev/null 2>&1 && BUSY=yes
keep() { case "$REFS
" in *"
$1
"*) return 0 ;; esac; [ "$BUSY" = yes ] && [ -f "$1/.ready" ] && "$1/bin/python" -m pip --version >/dev/null 2>&1; }
for OLD in "$KHOME"/env-*-incomplete-*; do
    [ -e "$OLD" ] || [ -L "$OLD" ] || continue
    T=$(cd "$OLD" 2>/dev/null && pwd -P || true)
    if [ -L "$OLD" ]; then
        rm -f "$OLD"
        case "$T" in "$KREAL"/environments/build.*) keep "$T" || rm -rf "$T" ;; esac
    else
        rm -rf "$OLD"
    fi
done
if [ -d "$KHOME/environments" ]; then
    find "$KHOME/environments" -mindepth 1 -maxdepth 1 -name 'build.*' -type d -mmin +60 2>/dev/null | while read -r B; do
        R=$(cd "$B" && pwd -P) || continue
        keep "$R" || rm -rf "$R"
    done
fi
sync_env
cd "$SRC"
echo "[openrappter] kernel $SHA on 127.0.0.1:$PORT home $KHOME"
# Grail layers beside this file (staging) are applied in memory; with none on, layered.py is plain brainstem.py.
if [ -f "$HERE/layered.py" ]; then PORT="$PORT" exec "$VENV/bin/python" "$HERE/layered.py"; fi
PORT="$PORT" exec "$VENV/bin/python" brainstem.py
