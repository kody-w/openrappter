#!/bin/bash
# The night study, run THROUGH THE APP (--say), in its own home, at low priority. Never the mini's own install.
# Started by launchd (com.openrappter.enemy-study). Stop it: launchctl bootout gui/$(id -u)/com.openrappter.enemy-study
set -u
R=$HOME/freetier-kodysi
export HOME=$R/enemy-home PATH=$R/../.cargo/bin:/usr/bin:/bin:/usr/sbin:/sbin OPENRAPPTER_OWN_PORT=18811
unset OPENRAPPTER_MIND
B=$R/enemy-src/target/release/openrappter; LOG=$HOME/.openrappter/study/night.log
mkdir -p "$(dirname "$LOG")"
say() { echo "== $(date +%FT%T) $1" >> "$LOG"; nice -n 15 "$B" --say "$1" >> "$LOG" 2>&1; }
say "study the next repo"
for i in 1 2 3 4 5 6; do
  out=$(nice -n 15 "$B" --say "act on what you studied" 2>&1); echo "== $(date +%FT%T) act $i: $out" >> "$LOG"
  case "$out" in *"Nothing waits"*) break;; esac
done
say "what did you study"
