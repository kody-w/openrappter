#!/bin/bash
# Real asks through the built binary, each with a cheap pass/fail check. Prints "SCORE N of M".
# Uses the Brainstem at OPENRAPPTER_MIND (default :7130; never :7071). Restores the creature's name and the fact book after.
set -u
cd "$(dirname "$0")/.."
BIN=./target/release/openrappter
export OPENRAPPTER_MIND="${OPENRAPPTER_MIND:-http://127.0.0.1:7130}"
case "$OPENRAPPTER_MIND" in *:7071*) echo "never :7071"; exit 2;; esac
unset OPENRAPPTER_NAME
OR="$HOME/.openrappter"
SET="$OR/settings.json"; BOOK="$OR/memory/$(echo "$OPENRAPPTER_MIND" | sed -E 's#^[a-z]+://##; s#/.*##; s#:([0-9]+)$#-\1#' | tr 'A-Z' 'a-z' | sed 's/[^a-z0-9-]/-/g').txt"
BK=$(mktemp -d)
[ -f "$SET" ] && cp "$SET" "$BK/settings.json"
[ -f "$BOOK" ] && cp "$BOOK" "$BK/book.txt"
restore() {
  if [ -f "$BK/settings.json" ]; then cp "$BK/settings.json" "$SET"; else rm -f "$SET"; fi
  if [ -f "$BK/book.txt" ]; then cp "$BK/book.txt" "$BOOK"; else rm -f "$BOOK"; fi
  rm -rf "$BK"
}
trap restore EXIT

PASS=0; TOTAL=0
say() { "$BIN" --say "$1" 2>&1; }
JARGON='\b(AI|LLM|API|JSON|endpoint|agent\.py|kernel|token|stack trace|panicked|Traceback)\b'
# check NAME CMD... : CMD reads $OUT; returns 0 on pass
record() { TOTAL=$((TOTAL+1)); if [ "$2" = 1 ]; then PASS=$((PASS+1)); echo "PASS $1"; else echo "FAIL $1 :: $(echo "$3" | tr '\n' ' ' | cut -c1-200)"; fi; }
# majority of 3 for asks that go to the mind
mind_ask() { # name, words, egrep-must, egrep-mustnot(optional)
  local ok=0 out=""
  for i in 1 2 3; do
    out=$(say "$2")
    if echo "$out" | grep -Eiq "$3" && { [ -z "${4:-}" ] || ! echo "$out" | grep -Eq "$4"; }; then ok=$((ok+1)); fi
    [ $ok -ge 2 ] && break
    [ $i -ge 2 ] && [ $ok -eq 0 ] && break
  done
  record "$1" $([ $ok -ge 2 ] && echo 1 || echo 0) "$out"
}

# 1 version
OUT=$("$BIN" --version 2>&1); record "version" $(echo "$OUT" | grep -Eq '^openrappter [0-9]+\.[0-9]+\.[0-9]+' && echo 1 || echo 0) "$OUT"
# 2 unknown flag: plain message, exit 2, no panic
OUT=$("$BIN" --frobnicate 2>&1); C=$?; record "unknown flag" $([ $C = 2 ] && echo "$OUT" | grep -q "I don't know" && ! echo "$OUT" | grep -q panicked && echo 1 || echo 0) "$OUT"
# 3 help
OUT=$("$BIN" --help 2>&1); record "help" $(echo "$OUT" | grep -q -- '--find' && echo 1 || echo 0) "$OUT"
# 4 naming (local)
OUT=$(say "Call yourself Moss"); record "naming reply" $(echo "$OUT" | grep -q "Moss" && echo 1 || echo 0) "$OUT"
# 5 name asked of the mind
mind_ask "knows its name" "What is your name? Answer in one short sentence." "Moss"
# 6 remember (local)
OUT=$(say "remember that my boat is called Blue Heron"); record "remember reply" $(echo "$OUT" | grep -qi "remember" && echo 1 || echo 0) "$OUT"
# 7 recall from the mind
mind_ask "recalls a fact" "What is my boat called? Answer in one short sentence." "Blue Heron"
# 8 forget (local)
OUT=$(say "forget that my boat is called Blue Heron"); record "forget reply" $(echo "$OUT" | grep -qi "forgotten" && echo 1 || echo 0) "$OUT"
# 9 forgotten for real
OUT=$(grep -i "blue heron" "$BOOK" 2>/dev/null); record "fact gone from book" $([ -z "$OUT" ] && echo 1 || echo 0) "$OUT"
# 10 forget something never said: plain answer
OUT=$(say "forget that I own a zebra"); record "forget unknown" $(echo "$OUT" | grep -qi "didn't have" && echo 1 || echo 0) "$OUT"
# 11 plain question, plain words
mind_ask "plain answer" "How many days are in a week? Answer in one short sentence." "seven|7" "$JARGON"
# 12 naming with trailing punctuation and quotes
OUT=$(say "Your name is \"Fern\"!"); record "naming with quotes" $(echo "$OUT" | grep -q "I'm Fern now" && echo 1 || echo 0) "$OUT"
# 13 empty say gives a plain message, not a crash
OUT=$("$BIN" --say 2>&1); C=$?; record "say with no words" $([ $C = 2 ] && echo "$OUT" | grep -q 'openrappter --say "' && echo 1 || echo 0) "$OUT"
OUT=$("$BIN" --help 2>&1); record "help shows --say" $(echo "$OUT" | grep -q -- '--say' && echo 1 || echo 0) "$OUT"
# 14 remember with no fact: plain answer
OUT=$(say "remember that"); record "remember nothing" $(echo "$OUT" | grep -q "Tell me what to remember" && echo 1 || echo 0) "$OUT"
# 15 other ways of naming, then asked of the mind
OUT=$(say "Please change your name to Juniper."); record "rename phrasing reply" $(echo "$OUT" | grep -q "Juniper" && echo 1 || echo 0) "$OUT"
mind_ask "knows renamed name" "What is your name? Answer in one short sentence." "Juniper"
# 16 remember / forget without "that": kept in the book a person can edit
OUT=$(say "Please remember my dog is named Rex."); record "remember without that" $(grep -q "Rex" "$BOOK" 2>/dev/null && echo 1 || echo 0) "$OUT"
OUT=$(say "forget about my dog"); record "forget without that" $(! grep -q "Rex" "$BOOK" 2>/dev/null && echo "$OUT" | grep -qi "forgotten" && echo 1 || echo 0) "$OUT"

OUT=$("$BIN" --help 2>&1); record "help in plain words" $(! echo "$OUT" | grep -Eq '\bAIs?\b' && echo 1 || echo 0) "$(echo "$OUT" | grep -E '\bAIs?\b')"
# 17 notebook: read back what it remembers, and fix one in plain words
say "remember that my favorite color is blue" >/dev/null
OUT=$(say "What do you remember about me?"); record "notebook read back" $(echo "$OUT" | grep -q -- "- my favorite color is blue" && echo 1 || echo 0) "$OUT"
OUT=$(say "That's wrong, it's green."); record "notebook fix" $(grep -q "my favorite color is green" "$BOOK" 2>/dev/null && ! grep -q "color is blue" "$BOOK" && echo 1 || echo 0) "$OUT"
mind_ask "fix reaches the mind" "What is my favorite color? Answer in one short sentence." "green"

echo "SCORE $PASS of $TOTAL"
