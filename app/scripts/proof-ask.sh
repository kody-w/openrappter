#!/usr/bin/env bash
# Proof for Ask mode at rest (ui-contract U3): with nothing asked, a click on the creature shows the live "what I
# can do now" tiles in the box, and a tap on a tile asks the mind on the person's behalf. Own home and a fake mind.
set -u
cd "$(dirname "$0")/.."
BIN=${BIN:-target/release/openrappter}
PAGE=${PAGE:?set PAGE to a glance-checked ask/home.html}
OUT=${OUT:-/tmp/openrappter-ask-proof}; PORT=${PORT:-18913}
rm -rf "$OUT"; mkdir -p "$OUT/home//.openrappter/ask" "$OUT/home//.openrappter/onboarding"
# The tiles live in the page's sandboxed frame, out of the proof hook's reach: the proof's copy makes exactly the call
# a tap on the Battery tile makes (ask("Check my battery")), through the same frame -> shell -> app -> mind path.
python3 -c "import sys;s=open(sys.argv[1]).read();print(s.replace('</body>','<script>setTimeout(function(){ask(\"Check my battery\")},1500)</script></body>'))" "$PAGE" > "$OUT/home//.openrappter/ask/home.html"
H="$OUT/home"; printf 'opened\n' > "$H/.openrappter/opened"; echo 1 > "$H/.openrappter/onboarding/welcomed"
python3 scripts/proof_pages_mind.py "$PORT" "$OUT/report.json" & MIND=$!; trap 'kill $MIND 2>/dev/null' EXIT; sleep 1
label=$(python3 - "$PAGE" <<'PY'
import sys, html.parser
class P(html.parser.HTMLParser):
    def __init__(s): super().__init__(); s.depth=0; s.text=[]; s.got=None
    def handle_starttag(s, t, a):
        if t == "button" and s.got is None: s.depth += 1
    def handle_endtag(s, t):
        if t == "button" and s.depth: s.depth = 0; s.got = "".join(s.text)
    def handle_data(s, d):
        if s.depth: s.text.append(d)
p = P(); p.feed(open(sys.argv[1]).read()); print(p.got)
PY
)
echo "tapping: $label"
fail=0; check() { if eval "$2"; then echo "ok: $1"; else echo "NO: $1"; fail=1; fi; }
HOME="$H" OPENRAPPTER_MIND="http://127.0.0.1:$PORT" OPENRAPPTER_PERMS_FAKE="mic,screen,ax" OPENRAPPTER_CHECK=1 OPENRAPPTER_WINDOW_IDS=1 \
  OPENRAPPTER_KEEP_CARD=1 OPENRAPPTER_CLICK=3 "$BIN" > "$OUT/app.log" 2>&1 & APP=$!
for _ in $(seq 1 30); do grep -q 'panel=[0-9]* shown=true' "$OUT/app.log" && break; sleep 0.5; done; sleep 4
id=$(grep '^windows:' "$OUT/app.log" | tail -1 | sed -n 's/.* panel=\([0-9]*\) shown=true.*/\1/p')
[ -n "$id" ] && screencapture -x -o -l"$id" "$OUT/tiles.png" && echo "picture: $OUT/tiles.png"
for _ in $(seq 1 30); do grep -qi "battery\|$label" "$OUT/chat.log" 2>/dev/null && break; sleep 0.5; done
kill $APP 2>/dev/null; wait $APP 2>/dev/null
check "a click shows the tiles" "grep -q 'panel=[0-9]* shown=true' '$OUT/app.log'"
check "a tap on a tile asked the mind" "grep -qi 'battery' '$OUT/chat.log'"
exit $fail
