#!/bin/sh
# Your AI lives on. OpenRappter: one raptor answers, a pack gets it done.
# The product installer (LAYERS.md rule 8: install from the top). It installs the OpenRappter app, then the keeper
# (RarKeeper), whose `init` ensures the Brainstem; then your rappter hatches. Versions and checksums come from
# bundle.lock, the one set known to work together.
#
#   curl -fsSL https://kody-w.github.io/openrappter/install.sh | sh
#
# Until the bundle has signed releases this is behind a flag: OPENRAPPTER_BUNDLE=1, with OPENRAPPTER_BUNDLE_BASE
# naming a folder (or URL) that holds the assets and its own bundle.lock (the stack end-to-end tests make one).
# Options: OPENRAPPTER_BIN_DIR (default ~/.local/bin)  OPENRAPPTER_APP_DIR (default /Applications)  OPENRAPPTER_NO_HATCH=1
set -eu
say() { printf '%s\n' "$*" >&2; }
fail() { say "OpenRappter couldn't be installed: $*"; exit 1; }

BASE="${OPENRAPPTER_BUNDLE_BASE:-https://github.com/kody-w/openrappter/releases/latest/download}"
BIN_DIR="${OPENRAPPTER_BIN_DIR:-$HOME/.local/bin}"
APP_DIR="${OPENRAPPTER_APP_DIR:-/Applications}"
WORK="$HOME/.openrappter/cache/install"
BACKUPS="$HOME/.openrappter/backups"
mkdir -p "$WORK" "$BIN_DIR" "$BACKUPS"

fetch() { # fetch <name> <to>
  case "$BASE" in
    http://*|https://*) curl -fsSL "$BASE/$1" -o "$2" ;;
    *) cp "$BASE/$1" "$2" ;;
  esac
}
sha() { if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1; else sha256sum "$1" | cut -d' ' -f1; fi; }
lock() { awk -v k="$1" -v f="${2:-2}" '$1==k {print $f}' "$WORK/bundle.lock"; }

fetch bundle.lock "$WORK/bundle.lock" || fail "couldn't read bundle.lock"
if [ "$(lock released)" != "true" ] && [ "${OPENRAPPTER_BUNDLE:-}" != "1" ]; then
  say "The one-line OpenRappter bundle isn't released yet. (Developers: OPENRAPPTER_BUNDLE=1 with a local bundle.)"
  exit 2
fi

os=$(uname -s); arch=$(uname -m)
case "$os-$arch" in
  Darwin-*) orp=darwin-universal; case "$arch" in arm64) rk=darwin-arm64 ;; *) rk=darwin-x86_64 ;; esac ;;
  Linux-x86_64) orp=linux-x86_64; rk=linux-x86_64 ;;
  *) fail "no ready-made build for $os $arch" ;;
esac

get() { # get <component> <asset key> -> path of a checksum-checked download
  file=$(lock "$1.$2" 2); want=$(lock "$1.$2" 3)
  [ -n "$file" ] && [ -n "$want" ] && [ "$want" != "-" ] || fail "bundle.lock has no released checksum for $1 ($2)"
  fetch "$file" "$WORK/$file" || fail "couldn't download $file"
  [ "$(sha "$WORK/$file")" = "$want" ] || fail "$file doesn't match its checksum"
  if command -v cosign >/dev/null 2>&1 && fetch "$file.sig" "$WORK/$file.sig" 2>/dev/null && fetch "$file.pem" "$WORK/$file.pem" 2>/dev/null; then
    cosign verify-blob --certificate "$WORK/$file.pem" --signature "$WORK/$file.sig" \
      --certificate-identity-regexp "github.com/$(lock "$1.repo")" --certificate-oidc-issuer https://token.actions.githubusercontent.com "$WORK/$file" >/dev/null 2>&1 \
      || fail "$file isn't signed by its own release workflow"
  fi
  printf '%s' "$WORK/$file"
}

# 1. The app (where there's a desktop), with the previous one kept for rollback.
a=$(get openrappter "$orp")
k=$(get rar-keeper "$rk")
rm -rf "$WORK/rk" && mkdir -p "$WORK/rk" && tar -xzf "$k" -C "$WORK/rk"
[ -f "$WORK/rk/rar-keeper" ] || fail "the keeper download is incomplete"
rm -rf "$WORK/orp" && mkdir -p "$WORK/orp" && tar -xzf "$a" -C "$WORK/orp"
stamp=$(date +%Y%m%d-%H%M%S)-$$
last=
if [ "$os" = Darwin ] && [ -d "$WORK/orp/OpenRappter.app" ]; then
  if [ -d "$APP_DIR/OpenRappter.app" ]; then last="$BACKUPS/OpenRappter-$stamp.app"; ditto "$APP_DIR/OpenRappter.app" "$last"; fi
  rm -rf "$APP_DIR/OpenRappter.app.new" && ditto "$WORK/orp/OpenRappter.app" "$APP_DIR/OpenRappter.app.new"
  rm -rf "$APP_DIR/OpenRappter.app" && mv "$APP_DIR/OpenRappter.app.new" "$APP_DIR/OpenRappter.app"
  ln -sf "$APP_DIR/OpenRappter.app/Contents/MacOS/openrappter" "$BIN_DIR/openrappter"
else
  if [ -f "$BIN_DIR/openrappter" ]; then last="$BACKUPS/openrappter-$stamp"; cp "$BIN_DIR/openrappter" "$last"; fi
  cp "$WORK/orp/openrappter" "$BIN_DIR/openrappter.new" && chmod +x "$BIN_DIR/openrappter.new" && mv "$BIN_DIR/openrappter.new" "$BIN_DIR/openrappter"
fi
ORP="$BIN_DIR/openrappter"
"$ORP" --version >/dev/null 2>&1 || {
  if [ -z "$last" ]; then
    rm -f "$ORP"
    if [ "$os" = Darwin ] && [ -d "$WORK/orp/OpenRappter.app" ]; then
      mv "$APP_DIR/OpenRappter.app" "$BACKUPS/failed-$stamp.app"
    fi
    fail "the new program didn't start"
  fi
  case "$last" in *.app) rm -rf "$APP_DIR/OpenRappter.app"; ditto "$last" "$APP_DIR/OpenRappter.app" ;; ?*) cp "$last" "$BIN_DIR/openrappter" ;; esac
  say "The new OpenRappter didn't start, so I put the previous one back."
  exit 1; }

# 2. The keeper, which ensures the Brainstem (L1) from the pinned distribution tag.
cp "$WORK/rk/rar-keeper" "$BIN_DIR/rar-keeper.new" && chmod +x "$BIN_DIR/rar-keeper.new" && mv "$BIN_DIR/rar-keeper.new" "$BIN_DIR/rar-keeper"
export OPENRAPPTER_KEEPER_BIN="$BIN_DIR/rar-keeper"
setup=0
"$OPENRAPPTER_KEEPER_BIN" init >&2 || setup=$?
case "$setup" in 0|3) ;; *) fail "keeper setup failed; retry setup before using the app" ;; esac

# 3. Agents from an older OpenRappter move into the Brainstem (undoable), and the rappter hatches.
"$ORP" migrate --apply >&2 || fail "agent migration failed"
[ -n "${OPENRAPPTER_NO_HATCH:-}" ] || "$ORP" rappter >&2 || fail "couldn't prepare your RAR"
"$ORP" stack >&2 || exit 3
rm -rf "$WORK"
if [ "$setup" = 3 ]; then
  say "Your AI lives on. Sign in to finish setup."
  exit 3
fi
echo "All set. Your AI lives on. Your rappter is ready."
