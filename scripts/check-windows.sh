#!/bin/bash
# check-windows.sh: does the Windows code compile? Said on a Mac in half a minute, without a Windows computer.
# Needs `rustup target add x86_64-pc-windows-msvc` once. One library brings C code, for which a Mac has no Windows headers;
# `cargo check` never links, so a stand-in that writes empty files is enough for it. It proves types, not that it runs.
set -u
cd "$(dirname "$0")/.." || exit 1
D=$(mktemp -d); trap 'rm -rf "$D"' EXIT
cat > "$D/cc" <<'CC'
#!/bin/bash
for a in "$@"; do case "$a" in -Fo*|/Fo*) : > "${a:3}";; -out:*|/OUT:*|-OUT:*|/out:*) : > "${a:5}";; esac; done
prev=""; for a in "$@"; do [ "$prev" = "-o" ] && : > "$a"; prev="$a"; done; exit 0
CC
chmod +x "$D/cc"
export CC_x86_64_pc_windows_msvc="$D/cc" AR_x86_64_pc_windows_msvc="$D/cc" CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-target}/check-windows"
cargo check --locked --target x86_64-pc-windows-msvc "$@"
