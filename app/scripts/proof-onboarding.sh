#!/usr/bin/env bash
# Proof: the first minutes with OpenRappter on the real Mac face, in a throwaway home (onboard.rs).
# 0. A fresh install's very first launch: the welcome waits in the card by itself. Picture of the card panel.
# 1-6. Each step's page opened in its own window (the harness presses "Open in a window" as a person's click
#    would): welcome, recommendation, the 20-second preview (mid-run and done), the first task on their file with
#    "You vs one helper", bring your stuff, swap pack. Pictures of that one window only, by its window number.
# The owner's own OpenRappter is never touched; nothing takes focus. Pictures go to $OUT.
set -u
cd "$(dirname "$0")/.."
BIN=${BIN:-target/release/openrappter}
OUT=${OUT:-$PWD/target/onboarding-proof}
rm -rf "$OUT"; mkdir -p "$OUT/home//.openrappter"
export HOME="$OUT/home" OPENRAPPTER_MIND="http://127.0.0.1:9" OPENRAPPTER_OWN_PORT=9 OPENRAPPTER_PERMS_FAKE="mic,screen,ax" OPENRAPPTER_PAGE_PROOF=1 OPENRAPPTER_CHECK=1
unset OPENRAPPTER_HOME
printf 'opened\n' > "$HOME/.openrappter/opened"
shot() {
  [ -n "$1" ] || { echo "no picture: no window ($2)"; return; }
  for _ in 1 2 3 4 5; do screencapture -x -o -l"$1" "$2" 2>/dev/null && { echo "picture: $2"; return; }; sleep 1; done; echo "no picture: $2"
}
# One page in its own window; pictures at the given seconds after it opens.
window() {   # page-file picture-name seconds...
  local page=$1 name=$2; shift 2
  local app id
  for _try in 1 2 3; do   # the press can come before the page is ready: try again
    "$BIN" --show "$page" >/dev/null
    OPENRAPPTER_PAGE_PRESS="Open in a window" "$BIN" > "$OUT/$name.log" 2>&1 & app=$!
    for _ in $(seq 1 40); do grep -q '^page window: [0-9]' "$OUT/$name.log" && break; sleep 0.5; done
    id=$(sed -n 's/^page window: \([0-9][0-9]*\) .*/\1/p' "$OUT/$name.log" | head -1)
    [ -n "$id" ] && break
    kill $app 2>/dev/null; wait $app 2>/dev/null
  done
  local waited=0
  for s in "$@"; do sleep $((s - waited)); waited=$s; shot "$id" "$OUT/$name-${s}s.png"; done
  kill $app 2>/dev/null; wait $app 2>/dev/null
}
step() { "$BIN" --welcome "$@" | tee -a "$OUT/steps.txt" | sed -n "s|^Saved to: ~|$HOME|p" | tail -1; }

echo "== 0. first launch: the welcome waits in the card by itself"
OPENRAPPTER_KEEP_CARD=1 OPENRAPPTER_WINDOW_IDS=1 "$BIN" > "$OUT/0-first-launch.log" 2>&1 & APP=$!
for _ in $(seq 1 60); do grep -q '^page: height' "$OUT/0-first-launch.log" && break; sleep 0.5; done
sleep 2; shot "$(grep '^windows:' "$OUT/0-first-launch.log" | tail -1 | sed -n 's/.* panel=\([0-9]*\) shown=true.*/\1/p')" "$OUT/0-first-launch-card.png"
kill $APP 2>/dev/null; wait $APP 2>/dev/null
grep -q '^first launch: the welcome is waiting' "$OUT/0-first-launch.log" && echo "ok: welcome queued on first launch" || echo "NO: welcome not queued"
OPENRAPPTER_KEEP_CARD=1 "$BIN" > "$OUT/0-second-launch.log" 2>&1 & APP=$!; sleep 6; kill $APP 2>/dev/null; wait $APP 2>/dev/null
grep -q '^first launch' "$OUT/0-second-launch.log" && echo "NO: welcome again" || echo "ok: nothing shows by itself on the second launch"

cat > "$OUT/cart.js" <<'EOF'
function cartTotal(items) {
  let total = 0;
  for (let i = 0; i <= items.length; i++) {
    total += items[i].price * items[i].qty;
  }
  return total;
}
EOF
mkdir -p "$OUT/export"
printf '# About me\n- Prefers short answers\n- Ships on Thursdays\n- Has a dog named Pip\n' > "$OUT/export/me.md"
printf '{"memories":[{"content":"Works in TypeScript and Rust"},{"content":"Hates long meetings"}]}' > "$OUT/export/memory.json"

echo "== 1. welcome";            window "$HOME/.openrappter/onboarding/pages/welcome.html" 1-welcome 3
echo "== 2. two taps + a file";  window "$(step pick code claude-code --file "$OUT/cart.js")" 2-recommendation 3
echo "== 3. watch it first";     P=$(step watch code-crew); window "$P" 3-preview 10 23
echo "== 4. hatch my pack";      P=$(step hatch code-crew); window "$P" 4-first-task 4 11
echo "== 5. bring your stuff";   window "$(step import "$OUT/export")" 5-bring-your-stuff 3; step import yes >/dev/null
echo "== 6. add / swap";         step add research-desk >/dev/null; "$BIN" --say "swap pack" > /dev/null; window "$HOME/.openrappter/onboarding/pages/last.html" 6-swap 3
"$BIN" --welcome stats --json | tee "$OUT/stats.json"
