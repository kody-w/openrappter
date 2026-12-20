#!/bin/sh
# Your AI lives on. RarKeeper: everything in its place.
# One line: curl -fsSL https://kody-w.github.io/rar-keeper/install.sh | sh
# Installs the rar-keeper program (checksum-checked), then `rar-keeper init`, which sets up your Brainstem if you
# don't have one, makes your RAR, files your agents and starts the keeper. Ends with one "All set." line.
# Options (environment): RAR_KEEPER_VERSION=vX.Y.Z  RAR_KEEPER_BIN_DIR=~/.local/bin  RAR_KEEPER_NO_INIT=1
set -eu
REPO="kody-w/rar-keeper"
BIN_DIR="${RAR_KEEPER_BIN_DIR:-$HOME/.local/bin}"
VERSION="${RAR_KEEPER_VERSION:-latest}"

say() { printf '%s\n' "$*" >&2; }
fail() { say "RarKeeper couldn't be installed: $*"; exit 1; }

os=$(uname -s); arch=$(uname -m)
case "$os-$arch" in
  Darwin-arm64) target=aarch64-apple-darwin ;;
  Darwin-x86_64) target=x86_64-apple-darwin ;;
  Linux-x86_64) target=x86_64-unknown-linux-gnu ;;
  Linux-aarch64|Linux-arm64) target=aarch64-unknown-linux-gnu ;;
  *) fail "no ready-made build for $os $arch (try: cargo install --git https://github.com/$REPO)" ;;
esac
command -v curl >/dev/null 2>&1 || fail "curl is needed"

if [ "$VERSION" = latest ]; then base="https://github.com/$REPO/releases/latest/download"; else base="https://github.com/$REPO/releases/download/$VERSION"; fi
asset="rar-keeper-$target.tar.gz"
work="${HOME}/.rar-keeper/cache/install"
mkdir -p "$work" "$BIN_DIR"
curl -fsSL "$base/$asset" -o "$work/$asset" || fail "couldn't download $asset"
curl -fsSL "$base/$asset.sha256" -o "$work/$asset.sha256" || fail "couldn't download its checksum"
want=$(cut -d' ' -f1 < "$work/$asset.sha256")
if command -v shasum >/dev/null 2>&1; then got=$(shasum -a 256 "$work/$asset" | cut -d' ' -f1); else got=$(sha256sum "$work/$asset" | cut -d' ' -f1); fi
[ "$want" = "$got" ] || fail "the download's checksum doesn't match"
tar -xzf "$work/$asset" -C "$work"
mv "$work/rar-keeper" "$BIN_DIR/rar-keeper"
chmod +x "$BIN_DIR/rar-keeper"
rm -rf "$work"

case ":$PATH:" in *":$BIN_DIR:"*) ;; *) say "Add $BIN_DIR to your PATH to run rar-keeper from anywhere." ;; esac
[ -n "${RAR_KEEPER_NO_INIT:-}" ] && exit 0
exec "$BIN_DIR/rar-keeper" init
