#!/bin/bash
# Judge v3, Mac: the real install on a fresh account. Installs OpenRappter from its .dmg into /Applications and
# runs the first five minutes against the installed app, not a development build. Every step is PASS, FAIL or
# SKIP (needs a person, e.g. approving a sign-in code on GitHub); SKIP is never counted as a pass.
#   scripts/v3/judge-mac.sh <OpenRappter-*.dmg>        writes v3-mac.json and prints a score; exit 1 on any FAIL
# Run it only on a machine you can spare (CI): it installs into /Applications and starts the app.
set -u
DMG="${1:?give the .dmg}"
APP=/Applications/OpenRappter.app
B="$APP/Contents/MacOS/openrappter"
PORT=18790
RESULTS=()
pass=0; fail=0; skip=0
step() {   # name, PASS|FAIL|SKIP, detail
  case "$2" in PASS) pass=$((pass+1));; FAIL) fail=$((fail+1));; SKIP) skip=$((skip+1));; esac
  echo "$2 $1${3:+ :: $3}"
  RESULTS+=("$(python3 -c 'import json,sys; print(json.dumps({"step": sys.argv[1], "result": sys.argv[2], "detail": sys.argv[3]}))' "$1" "$2" "${3:-}")")
}
health() { curl -s --max-time 3 "http://127.0.0.1:$PORT/health"; }
wait_health() {   # seconds
  local end=$((SECONDS + $1)); while [ $SECONDS -lt $end ]; do h=$(health); [ -n "$h" ] && { echo "$h"; return 0; }; sleep 5; done; return 1
}

# 0. A fresh account: nothing of OpenRappter's is here yet.
if [ -e "$HOME/.openrappter" ] || [ -e "$APP" ]; then step "fresh account" FAIL "~/.openrappter or the app is already here"; else step "fresh account" PASS; fi

# 1. Install from the .dmg, the way a person does.
M=$(mktemp -d); if hdiutil attach -quiet -nobrowse -readonly -mountpoint "$M" "$DMG" && cp -R "$M/OpenRappter.app" /Applications/ && hdiutil detach -quiet "$M"; then
  step "installs from the .dmg" PASS; else step "installs from the .dmg" FAIL "hdiutil or copy failed"; fi
if v=$("$B" --version 2>&1) && grep -Eq '^openrappter [0-9]+\.[0-9]+\.[0-9]+[^ ]* \((stable|preview)\)$' <<<"$v"; then
  step "the installed program runs" PASS "$v"
else
  step "the installed program runs" FAIL "$v"
fi

# 2. First launch with no Brainstem at all: the app starts its own, from the launcher it carries.
open "$APP"
h=$(wait_health 1200) && step "first launch starts its own Brainstem" PASS "$(echo "$h" | head -c 120)" || step "first launch starts its own Brainstem" FAIL "nothing answered on :$PORT within 20 minutes"
pgrep -f "$B" >/dev/null && step "the app is running" PASS || step "the app is running" FAIL "no process"

# 3. Sign-in: the code the card shows is a real GitHub device code for github.com/login/device.
code=$(curl -s --max-time 30 -X POST "http://127.0.0.1:$PORT/login" -H 'Content-Type: application/json' -d '{}')
uc=$(echo "$code" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("user_code",""), d.get("verification_uri",""))' 2>/dev/null)
[[ "$uc" == *-*" https://github.com/login/device"* ]] && step "sign-in gives a real GitHub code" PASS "$uc" || step "sign-in gives a real GitHub code" FAIL "$(echo "$code" | head -c 160)"
step "sign-in approved on GitHub" SKIP "needs a person to approve the code"

# 4. The estate on a fresh account: no other Brainstem, said plainly.
e=$("$B" --estate 2>&1); [[ "$e" == *"No other Brainstem"* ]] && step "estate: none found, said plainly" PASS || step "estate: none found, said plainly" FAIL "$(echo "$e" | head -c 160)"

# 5. The Feed me card, and its first-win button's ability (works with no sign-in).
"$B" --say "feed me" >/dev/null 2>&1
ls "$HOME/.openrappter/needs" 2>/dev/null | grep -q '^feed-me' && step "Feed me card" PASS || step "Feed me card" FAIL "no card in ~/.openrappter/needs"
t=$("$B" --say "what fills my disk" 2>&1); [ -n "$t" ] && ! [[ "$t" == *"I don't know"* ]] && step "Try one now gives a real answer" PASS "$(echo "$t" | head -c 120)" || step "Try one now gives a real answer" FAIL "$(echo "$t" | head -c 160)"

# 6. Abilities: --add reaches its own Brainstem's shelf, and --skills lists each once.
A=$(mktemp -d)/clock_agent.py
printf 'from agents.basic_agent import BasicAgent\n\nclass ClockAgent(BasicAgent):\n    def __init__(self):\n        self.name = "Clock"\n        self.metadata = {"name": "Clock", "description": "The time.", "parameters": {"type": "object", "properties": {}}}\n        super().__init__(name=self.name, metadata=self.metadata)\n\n    def perform(self, **kwargs):\n        return "noon"\n' > "$A"
a=$("$B" --add "$A" 2>&1); K="$HOME/.openrappter/kernel/src/rapp_brainstem/agents"
[[ "$a" == *"ask me for it in chat"* ]] && [ -f "$K/Skills I learned/clock_agent.py" ] && step "--add reaches its Brainstem" PASS || step "--add reaches its Brainstem" FAIL "$(echo "$a" | head -c 160)"
l=$("$B" --skills 2>&1); d=$(echo "$l" | awk 'NR>1{print $1}' | sort | uniq -d | wc -l | tr -d ' ')
[[ "$l" == *"abilit"* ]] && [ "$d" = 0 ] && step "--skills lists each ability once" PASS || step "--skills lists each ability once" FAIL "$(echo "$l" | head -c 160)"

# 7. Another AI tool's skills come in.
mkdir -p "$HOME/.claude/skills/tidy-notes"; printf -- '---\nname: tidy-notes\ndescription: Tidy my notes.\n---\n\nSort by date.\n' > "$HOME/.claude/skills/tidy-notes/SKILL.md"
ti=$("$B" --take-in 2>&1); [[ "$ti" == *"Took in tidy-notes"* ]] && step "--take-in" PASS || step "--take-in" FAIL "$(echo "$ti" | head -c 160)"

# 8. Something's wrong: a report with nothing private in it.
"$B" --report >/dev/null 2>&1; rf=$(ls "$HOME/.openrappter/reports/"*.md 2>/dev/null | head -1)
if [ -n "$rf" ] && ! grep -q "$USER\|$HOME" "$rf"; then step "report has nothing private" PASS; else step "report has nothing private" FAIL "${rf:-no report}"; fi

# 9. Use it from a terminal by name.
if "$B" --cli >/dev/null 2>&1 && n=$(zsh -c 'source ~/.zshrc 2>/dev/null; openrappter --version' 2>&1) && [[ -n "$v" && "$n" == "$v" ]]; then
  step "--cli by name" PASS
else
  step "--cli by name" FAIL "${n:-CLI setup failed}"
fi

# 10. A kernel restart cleans a leftover setup (the race of two starts): plant one, stop the kernel, let the app
# start it again, look.
KH="$HOME/.openrappter/kernel"; SHA=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["sha"])' "$APP/Contents/Resources/kernel/kernel.json")
mkdir -p "$KH/environments/build.LEFTOVER/bin"; ln -s "$KH/environments/build.LEFTOVER" "$KH/env-$SHA-incomplete-99999" 2>/dev/null
touch -t 202001010000 "$KH/environments/build.LEFTOVER"
pid=$(lsof -ti "tcp:$PORT" -sTCP:LISTEN | head -1); [ -n "$pid" ] && kill "$pid"
sleep 5; h=$(wait_health 900) && step "the kernel comes back after a restart" PASS || step "the kernel comes back after a restart" FAIL "nothing answered within 15 minutes"
left=$(ls "$KH" | grep -c incomplete); [ "$left" = 0 ] && [ ! -e "$KH/environments/build.LEFTOVER" ] && step "a restart cleans setup leftovers" PASS || step "a restart cleans setup leftovers" FAIL "$(ls "$KH" | grep incomplete)"

# 11. It quits cleanly.
osascript -e 'tell application id "com.airaptr.openrappter" to quit' >/dev/null 2>&1; sleep 3
pkill -f "$B" 2>/dev/null; true

total=$((pass+fail)); echo "SCORE $pass/$total ($skip skipped: need a person)"
printf '%s\n' "${RESULTS[@]}" | python3 -c 'import json,sys; rows=[json.loads(l) for l in sys.stdin]; json.dump({"judge": "v3", "system": "mac", "steps": rows}, open("v3-mac.json", "w"), indent=1)'
[ "$fail" = 0 ]
