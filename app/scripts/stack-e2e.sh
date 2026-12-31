#!/usr/bin/env bash
# Stack end-to-end (BUILD.md M8; ENGINEERING.md §4): the product installer, run the way a person runs it, in clean
# throwaway homes. Only the top layer owns these tests and bundle.lock.
#
#   clean install · the flag holds until release · N-1 → N upgrade keeps everything · rollback when the new one
#   won't start · carry (remove OpenRappter's home, restore, lose nothing) · chaos (Brainstem killed, corrupt
#   settings, Brainstem unreachable with no keeper) · a real ask through the stack.
#
# The layers below are the recorded fakes (fakes/) unless STACK_E2E_REAL=1 and bundle.lock names released,
# checksummed builds of rar-keeper and the Brainstem tag; until then the real-layer leg reports "skipped", never passed.
# Usage: BIN=target/release/openrappter bash scripts/stack-e2e.sh   (writes target/stack-e2e/report.json)
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="${BIN:-$ROOT/target/release/openrappter}"
OUT="$ROOT/target/stack-e2e"
rm -rf "$OUT"; mkdir -p "$OUT"
[ -x "$BIN" ] || { echo "build first: cargo build --release (BIN=$BIN)"; exit 2; }
pass=0; fail=0; results=()
check() { # check <name> <command...>
  local name="$1"; shift
  if ( "$@" ) >>"$OUT/log.txt" 2>&1; then pass=$((pass+1)); results+=("{\"check\":\"$name\",\"ok\":true}"); echo "ok   $name"
  else fail=$((fail+1)); results+=("{\"check\":\"$name\",\"ok\":false}"); echo "FAIL $name (see $OUT/log.txt)"; fi
}
sha() { if command -v shasum >/dev/null 2>&1; then shasum -a 256 ${1:+"$1"} | cut -d' ' -f1; else sha256sum ${1:+"$1"} | cut -d' ' -f1; fi; }
free_port() { python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])'; }
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) ORP_KEY=darwin-universal; RK_KEY=darwin-arm64 ;;
  Darwin-*) ORP_KEY=darwin-universal; RK_KEY=darwin-x86_64 ;;
  *) ORP_KEY=linux-x86_64; RK_KEY=linux-x86_64 ;;
esac

# make_bundle <dir> <openrappter program to ship>: the release assets plus a bundle.lock with their checksums.
make_bundle() {
  local d="$1" prog="$2"; rm -rf "$d"; mkdir -p "$d/a" "$d/k"
  cp "$prog" "$d/a/openrappter"; chmod +x "$d/a/openrappter"
  cp "$ROOT/fakes/fake_rar_keeper.py" "$d/k/rar-keeper"; chmod +x "$d/k/rar-keeper"
  local of; of=$(sed -nE "s/^openrappter\.$ORP_KEY ([^ ]+) .*/\1/p" "$ROOT/bundle.lock")
  local kf; kf=$(sed -nE "s/^rar-keeper\.$RK_KEY ([^ ]+) .*/\1/p" "$ROOT/bundle.lock")
  tar -czf "$d/$of" -C "$d/a" openrappter; tar -czf "$d/$kf" -C "$d/k" rar-keeper
  sed -E -e "s|^(openrappter\.$ORP_KEY [^ ]+) .*|\1 $(sha "$d/$of")|" -e "s|^(rar-keeper\.$RK_KEY [^ ]+) .*|\1 $(sha "$d/$kf")|" "$ROOT/bundle.lock" > "$d/bundle.lock"
}

# A world: a clean HOME and a fake Brainstem the keeper can (re)start on its own port.
new_world() {
  W="$OUT/$1"; rm -rf "$W"; mkdir -p "$W/home" "$W/bs/agents" "$W/bs/.brainstem_data" "$W/rk"
  local port; port=$(free_port)
  export HOME="$W/home" OPENRAPPTER_BIN_DIR="$W/home//bin" OPENRAPPTER_APP_DIR="$W/home//Applications"
  export OPENRAPPTER_BRAINSTEM_URL="http://127.0.0.1:$port" OPENRAPPTER_BRAINSTEM_DIR="$W/bs"
  export OPENRAPPTER_BRAINSTEM_AGENTS="$W/bs/agents" OPENRAPPTER_BRAINSTEM_DATA="$W/bs/.brainstem_data"
  export FAKE_RK_RECORDINGS="$ROOT/fakes/rar-keeper.v1" FAKE_RK_DIR="$W/rk" FAKE_BRAINSTEM_AGENTS="$W/bs/agents" FAKE_BS_PIDFILE="$W/bs.pids"
  export FAKE_RK_HEAL="python3 $ROOT/fakes/fake_brainstem_api.py $port $W/bs/agents >/dev/null 2>&1"
  export OPENRAPPTER_KEEPER_BIN="$OPENRAPPTER_BIN_DIR/rar-keeper"
  ORP="$OPENRAPPTER_BIN_DIR/openrappter"
}
end_world() { [ -f "${FAKE_BS_PIDFILE:-/nonexistent}" ] && while read -r p; do kill "$p" 2>/dev/null; done < "$FAKE_BS_PIDFILE"; return 0; }
healthy() { curl -fsS --max-time 2 "$OPENRAPPTER_BRAINSTEM_URL/health" >/dev/null 2>&1; }
install() { OPENRAPPTER_BUNDLE=1 OPENRAPPTER_BUNDLE_BASE="$1" sh "$ROOT/install.sh"; }

make_bundle "$OUT/bundle-n" "$BIN"
cat > "$OUT/n-1" <<EOF
#!/bin/sh
[ "\$1" = --version ] && { echo "openrappter 0.0.0 (N-1)"; exit 0; }
exec "$BIN" "\$@"
EOF
chmod +x "$OUT/n-1"; make_bundle "$OUT/bundle-n-1" "$OUT/n-1"
printf '#!/bin/sh\nexit 1\n' > "$OUT/broken"; chmod +x "$OUT/broken"; make_bundle "$OUT/bundle-broken" "$OUT/broken"

# 1. The flag holds: an unreleased bundle installs nothing without OPENRAPPTER_BUNDLE=1.
new_world flag
check "flag: unreleased bundle refuses without OPENRAPPTER_BUNDLE=1" sh -c "OPENRAPPTER_BUNDLE_BASE='$OUT/bundle-n' sh '$ROOT/install.sh'; [ \$? -eq 2 ] && [ ! -e '$ORP' ]"
end_world

new_world badkeeper
cp -R "$OUT/bundle-n" "$OUT/badkeeper-bundle"
keeper_asset=$(awk -v key="rar-keeper.$RK_KEY" '$1 == key {print $2}' "$ROOT/bundle.lock")
printf 'broken' >> "$OUT/badkeeper-bundle/$keeper_asset"
install "$OUT/badkeeper-bundle" > "$W/rejected.out" 2>&1; rc=$?
check "keeper checksum mismatch leaves both programs uninstalled" test "$rc" -ne 0 -a ! -e "$ORP" -a ! -e "$OPENRAPPTER_KEEPER_BIN"
end_world

new_world failedsetup
touch "$W/rk/down"
install "$OUT/bundle-n" > "$W/rejected.out" 2>&1; rc=$?
check "failed keeper setup is not reported as ready" test "$rc" -ne 0
check "no false success message" sh -c "! grep -q 'Your rappter is ready' '$W/rejected.out'"
end_world

# 2. Clean install: app, keeper, Brainstem ensured, rappter hatched, the saying in the last line, a real ask.
new_world clean
install "$OUT/bundle-n" > "$W/install.out" 2>"$W/install.err"; rc=$?
check "clean install exits 0" test $rc -eq 0
check "install's last line carries the saying" grep -q "Your AI lives on." "$W/install.out"
check "the keeper ensured the Brainstem" healthy
check "the rappter hatched (soul kept in L3, cards through the keeper)" test -s "$HOME/.openrappter/rappter/soul.md"
check "the stack reports all set" "$ORP" stack --no-wait
check "a real ask answers" sh -c "'$ORP' --say 'what time is it' | grep -q \"^It's \""
check "the Brainstem's engine files are untouched (no patching L1)" sh -c "[ -z \"\$(ls '$W/bs' | grep -v -e agents -e .brainstem_data)\" ]"

# 3. Chaos: the Brainstem is killed mid-run -> one plain line -> the keeper heals it -> recovery.
end_world; sleep 0.5
check "chaos: Brainstem down is one plain line" sh -c "'$ORP' stack --no-wait | grep -q \"Brainstem isn't running\""
check "chaos: heal brings it back" "$ORP" stack
check "chaos: recovered and answering" healthy
echo '{not json' > "$HOME/.openrappter/settings.json"
check "chaos: corrupt settings never crash an ask" sh -c "'$ORP' --say 'what time is it' | grep -q \"^It's \""
check "chaos: unreachable Brainstem with no keeper never crashes" sh -c "OPENRAPPTER_KEEPER_BIN= OPENRAPPTER_BRAINSTEM_URL=http://127.0.0.1:9 '$ORP' stack --no-wait; [ \$? -eq 3 ]"

# 4. Carry / lose nothing: OpenRappter's home is removed; everything comes back from the open copy.
mkdir -p "$HOME/.openrappter/chats"; echo '{"said":"remember the blue door"}' > "$HOME/.openrappter/chats/e2e.json"
echo '{"voice":"calm"}' > "$HOME/.openrappter/settings.json"
"$ORP" carry >/dev/null 2>&1
before=$(cd "$HOME/.openrappter" && cat chats/e2e.json settings.json rappter/soul.md 2>/dev/null | sha)
rm -rf "$HOME/.openrappter"
"$ORP" carry --restore >/dev/null 2>&1
after=$(cd "$HOME/.openrappter" 2>/dev/null && cat chats/e2e.json settings.json rappter/soul.md 2>/dev/null | sha)
check "carry: uninstall OpenRappter, restore, lose nothing" test -n "$before" -a "$before" = "$after" -a -s "$HOME/.openrappter/chats/e2e.json"
end_world

# 5. N-1 -> N upgrade keeps the person's things; the old app is kept for rollback.
new_world upgrade
install "$OUT/bundle-n-1" >/dev/null 2>&1
check "upgrade: N-1 installed" sh -c "'$ORP' --version | grep -q N-1"
echo '{"said":"keep me"}' > "$HOME/.openrappter/mine.json"
install "$OUT/bundle-n" >/dev/null 2>&1
check "upgrade: N is running" sh -c "! '$ORP' --version | grep -q N-1"
check "upgrade: the person's things are kept" grep -q "keep me" "$HOME/.openrappter/mine.json"
check "upgrade: N-1 kept for rollback" sh -c "ls '$HOME/.openrappter/backups/' | grep -q openrappter-"

# 6. Rollback: a new build that won't start is replaced by the previous one, automatically.
sleep 1; install "$OUT/bundle-broken" > "$W/rb.out" 2>&1; rc=$?
check "rollback: a broken update fails loudly" test $rc -ne 0
check "rollback: the previous app is back and runs" "$ORP" --version
end_world

# 7. The real layers below (released rar-keeper and the pinned Brainstem tag), once bundle.lock has them.
if [ "${STACK_E2E_REAL:-}" = 1 ] && grep -q '^released true' "$ROOT/bundle.lock"; then
  new_world real; unset OPENRAPPTER_BRAINSTEM_URL OPENRAPPTER_BRAINSTEM_DIR OPENRAPPTER_BRAINSTEM_AGENTS OPENRAPPTER_BRAINSTEM_DATA
  check "real layers: install from released bundle.lock" sh "$ROOT/install.sh"
  end_world
else
  results+=('{"check":"real layers (released rar-keeper + Brainstem tag)","ok":null,"skipped":"bundle.lock has no released rar-keeper yet"}')
  echo "skip real layers: bundle.lock has no released rar-keeper yet"
fi

printf '{"suite":"stack-e2e","os":"%s","passed":%d,"failed":%d,"results":[%s]}\n' "$(uname -s)" "$pass" "$fail" "$(IFS=,; echo "${results[*]}")" > "$OUT/report.json"
echo "$pass passed, $fail failed -> $OUT/report.json"
[ "$fail" -eq 0 ]
