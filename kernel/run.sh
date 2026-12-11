#!/bin/sh
# Starts the creature's own Brainstem (the pinned grail kernel, never patched) on 127.0.0.1:$PORT.
# With the app's own Python (a "bundle" folder beside the app's copy of this file, named in ./bundle-from) it needs
# nothing on the computer: no Python, no git, no network. Without one it falls back to the computer's Python and git.
# Keep the kernel's .env current: PORT always matches, keys new in .env.example are added, the person's own values stay.
sync_env() {
    [ -f "$SRC/.env.example" ] || return 0
    touch "$SRC/.env" && awk -v port="$PORT" '
        FILENAME == ARGV[1] { if ($0 ~ /^PORT=/) $0 = "PORT=" port; if ($0 ~ /^[A-Za-z_][A-Za-z0-9_]*=/) { k = $0; sub(/=.*/, "", k); have[k] = 1 } print; next }
        /^[A-Za-z_][A-Za-z0-9_]*=/ { k = $0; sub(/=.*/, "", k); if (!(k in have)) { if (k == "PORT") $0 = "PORT=" port; have[k] = 1; print } }
    ' "$SRC/.env" "$SRC/.env.example" > "$SRC/.env.new" && mv "$SRC/.env.new" "$SRC/.env"
}
HERE=$(cd "$(dirname "$0")" && pwd)
KHOME="${OPENRAPPTER_KERNEL_HOME:-$HOME/.openrappter/kernel}"
PORT="${OPENRAPPTER_KERNEL_PORT:-18790}"
BUNDLE=""
[ -f "$HERE/bundle-from" ] && BUNDLE=$(cat "$HERE/bundle-from"); [ -z "$BUNDLE" ] && [ -d "$HERE/bundle-$(uname -m)" ] && BUNDLE="$HERE/bundle-$(uname -m)"
[ -n "$BUNDLE" ] && [ -x "$BUNDLE/python/bin/python3" ] || BUNDLE=""
mkdir -p "$KHOME"
if [ -n "$BUNDLE" ]; then
    SHA=$(cat "$BUNDLE/sha")
    # The kernel writes beside itself (settings, agents), so it runs from a copy in its home, made once per pin.
    # A swap cut short (src moved aside, new one not in yet): bring back the newest set-aside copy first.
    if [ ! -d "$KHOME/src" ]; then
        LAST=$(ls -dt "$KHOME"/src.old-* 2>/dev/null | head -n 1)
        [ -n "$LAST" ] && mv "$LAST" "$KHOME/src"
    fi
    if [ "$(cat "$KHOME/src/.bundled-sha" 2>/dev/null)" != "$SHA" ]; then
        rm -rf "$KHOME/src.new" && cp -R "$BUNDLE/src" "$KHOME/src.new" && echo "$SHA" > "$KHOME/src.new/.bundled-sha" || exit 1
        if [ -d "$KHOME/src" ]; then
            # Keep the person's own agent files and data across a pin change.
            for d in agents .brainstem_data; do [ -d "$KHOME/src/rapp_brainstem/$d" ] && cp -Rn "$KHOME/src/rapp_brainstem/$d/." "$KHOME/src.new/rapp_brainstem/$d/" 2>/dev/null; done
            mv "$KHOME/src" "$KHOME/src.old-$$"
        fi
        mv "$KHOME/src.new" "$KHOME/src" || exit 1
        # A good swap: the set-aside copies are no longer needed.
        rm -rf "$KHOME"/src.old-*
    fi
    SRC="$KHOME/src/rapp_brainstem"
    sync_env
    cd "$SRC" || exit 1
    echo "[openrappter] kernel $SHA (own Python) on 127.0.0.1:$PORT home $KHOME"
    if [ -f "$HERE/layered.py" ]; then PYTHONPATH="$BUNDLE/site" PYTHONNOUSERSITE=1 PORT="$PORT" exec "$BUNDLE/python/bin/python3" "$HERE/layered.py"; fi
    PYTHONPATH="$BUNDLE/site" PYTHONNOUSERSITE=1 PORT="$PORT" exec "$BUNDLE/python/bin/python3" brainstem.py
fi
exec /bin/sh "$HERE/run-with-system-python.sh"
