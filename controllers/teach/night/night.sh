#!/bin/bash
# The night study, run THROUGH THE APP (--say), in its own home, at low priority. Never the mini's own install.
# Started by launchd (com.openrappter.enemy-study). Stop it: launchctl bootout gui/$(id -u)/com.openrappter.enemy-study
set -u
R=$HOME/freetier-kodysi
export HOME=$R/enemy-home PATH=$R/../.cargo/bin:/usr/bin:/bin:/usr/sbin:/sbin OPENRAPPTER_OWN_PORT=18811
unset OPENRAPPTER_MIND
[ -f "$HOME/.openrappter/study/night.env" ] && . "$HOME/.openrappter/study/night.env"   # this machine's own settings, like OLLAMA_HOST
B=$R/enemy-src/target/release/openrappter; LOG=$HOME/.openrappter/study/night.log
mkdir -p "$(dirname "$LOG")"
# A folder already in the home is never replaced by the app; bring the newest study part in from the source copy.
T=$HOME/.openrappter/controllers; S=$R/enemy-src/controllers
[ -d "$T/teach" ] && cp "$S/teach/study.py" "$S/teach/teach_agent.py" "$S/teach/enemies.json" "$T/teach/"
[ -d "$T/switch" ] && cp "$S/switch/switch_agent.py" "$T/switch/"
say() { echo "== $(date +%FT%T) $1" >> "$LOG"; nice -n 15 "$B" --say "$1" >> "$LOG" 2>&1; }
say "study the next repo"
for i in 1 2 3 4 5 6; do
  out=$(nice -n 15 "$B" --say "act on what you studied" 2>&1); echo "== $(date +%FT%T) act $i: $out" >> "$LOG"
  case "$out" in *"Nothing waits"*) break;; esac
done
say "what did you study"
