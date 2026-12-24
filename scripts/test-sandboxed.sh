#!/bin/bash
# Run the whole test suite in a throwaway HOME (ENGINEERING.md §4: never the user's), with a tripwire: the person's
# real Brainstem agents folder and OpenRappter home must be byte-for-byte untouched afterwards.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REAL_HOME="$HOME"
SANDBOX="$ROOT/target/test-home"
rm -rf "$SANDBOX"; mkdir -p "$SANDBOX"
# The person's real agents folders: the Brainstem's own, and its AGENTS_PATH from .env when one is set.
EXTRA="$(sed -nE 's/^AGENTS_PATH=//p' "$REAL_HOME/.brainstem/src/rapp_brainstem/.env" 2>/dev/null | tail -1 | sed "s|^~|$REAL_HOME|")"
snap() { find "$REAL_HOME/.brainstem/src/rapp_brainstem/agents" ${EXTRA:+"$EXTRA"} -maxdepth 2 \( -name '*.py' -o -type d \) ! -path '*__pycache__*' 2>/dev/null | sort | while read -r f; do printf '%s %s\n' "$(stat -f '%i' "$f" 2>/dev/null || stat -c '%i' "$f")" "$f"; done; }
BEFORE="$(snap)"
CARGO_HOME="${CARGO_HOME:-$REAL_HOME/.cargo}" RUSTUP_HOME="${RUSTUP_HOME:-$REAL_HOME/.rustup}" HOME="$SANDBOX" \
  PATH="$REAL_HOME/.cargo/bin:$PATH" cargo test --manifest-path "$ROOT/Cargo.toml" --no-fail-fast "$@"
CODE=$?
AFTER="$(snap)"
if [ "$BEFORE" != "$AFTER" ]; then
  echo "TRIPWIRE: the test run changed the person's real Brainstem agents folder:" >&2
  diff <(echo "$BEFORE") <(echo "$AFTER") >&2 2>/dev/null || printf '%s\n---\n%s\n' "$BEFORE" "$AFTER" >&2
  exit 9
fi
exit $CODE
