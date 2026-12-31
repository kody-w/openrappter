#!/usr/bin/env bash
# Proof for ui-contract U1: a card on screen is never replaced by a newer one by itself; the icon shows +N until the
# person acts. Runs the real Mac face in its own home; the owner's OpenRappter is never touched.
set -u
cd "$(dirname "$0")/.."
BIN=${BIN:-target/release/openrappter}
OUT=${OUT:-/tmp/openrappter-steady-proof}
rm -rf "$OUT"; mkdir -p "$OUT/home//.openrappter/needs"
export HOME="$OUT/home" OPENRAPPTER_MIND="http://127.0.0.1:9" OPENRAPPTER_PERMS_FAKE="mic,screen,ax" OPENRAPPTER_CHECK=1 OPENRAPPTER_KEEP_CARD=1 OPENRAPPTER_WINDOW_IDS=1
printf 'opened\n' > "$HOME/.openrappter/opened"
N="$HOME/.openrappter/needs"; now=$(date +%s)
need() { printf '{"id":"%s","title":"%s","opts":[{"label":"Got it","action":"ok"}],"created":%s}\n' "$1" "$2" "$3" > "$N/$1.json"; }
shot() { local id; id=$(grep '^windows:' "$OUT/app.log" | tail -1 | sed -n 's/.* panel=\([0-9]*\) shown=true.*/\1/p'); [ -n "$id" ] && [ "$id" != 0 ] && screencapture -x -o -l"$id" "$2" && echo "picture: $2"; }
fail=0; check() { if eval "$2"; then echo "ok: $1"; else echo "NO: $1"; fail=1; fi; }

need card-a "Card A: the one you are reading" "$now"
"$BIN" > "$OUT/app.log" 2>&1 & APP=$!
for _ in $(seq 1 40); do grep -q 'panel=[0-9]* shown=true' "$OUT/app.log" && break; sleep 0.5; done
sleep 2; shot x "$OUT/1-card-a.png"
need card-b "Card B: the next one in line" "$((now + 1))"
sleep 2
# The background steward answers card A while the person is still reading it (what happened to Pin).
printf '{"id":"card-a","label":"Got it","action":"ok","by":"copilot"}\n' > "$N/card-a.answer.json"
sleep 6; shot x "$OUT/2-still-card-a.png"
check "card B was held behind card A" "grep -q 'held: Some(\"card-b\") waits behind Some(\"card-a\")' '$OUT/app.log'"
check "it was held once, not on every redraw" "[ \$(grep -c '^held:' '$OUT/app.log') -eq 1 ]"
kill $APP 2>/dev/null; wait $APP 2>/dev/null

# 2. The person presses "Got it" on the held card A: it must not answer B, it shows B.
rm -f "$N"/*.json "$N"/archive/* 2>/dev/null; need card-a "Card A: the one you are reading" "$now"
OPENRAPPTER_PRESS="Got it" OPENRAPPTER_DEMO_HOLD=9 "$BIN" > "$OUT/app.log" 2>&1 & APP=$!
for _ in $(seq 1 40); do grep -q 'panel=[0-9]* shown=true' "$OUT/app.log" && break; sleep 0.5; done
sleep 2; need card-b "Card B: the next one in line" "$((now + 1))"
sleep 2; printf '{"id":"card-a","label":"Got it","action":"ok","by":"copilot"}\n' > "$N/card-a.answer.json"
sleep 9; shot x "$OUT/3-after-press-card-b.png"
check "the press on the handled card A was not taken as an answer to B" "grep -q 'pressed on Some(\"card-a\"), already handled' '$OUT/app.log' && ! ls '$N'/card-b.answer.json '$N'/archive/card-b.answer.json >/dev/null 2>&1"
kill $APP 2>/dev/null; wait $APP 2>/dev/null
exit $fail
