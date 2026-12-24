#!/bin/sh
# Re-record the rar-keeper envelopes OpenRappter's consumer tests replay, from the REAL program, in a throwaway HOME
# (offline, no Brainstem install, never `service`). RK=<path to rar-keeper>. It walks the flow OpenRappter drives:
# init -> rars -> deck-list (empty) -> adopt each starter card -> deck-list -> deck-use -> log -> undo -> summon ->
# orphans -> needs -> doctor. Paths inside the throwaway HOME are written as "~".
set -eu
RK="${RK:-rar-keeper}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/fakes/rar-keeper.v1"; H="$ROOT/target/rk-record/home"
rm -rf "$H"; mkdir -p "$H/.openrappter/rappter/deck" "$H/.brainstem/src/rapp_brainstem/agents" "$H/projects"
# GIT_CEILING_DIRECTORIES keeps git from finding this repo above the throwaway HOME.
export HOME="$H" RAR_KEEPER_NO_BRAINSTEM=1 RAR_KEEPER_OFFLINE=1 GIT_CEILING_DIRECTORIES="$H"
rec() { # rec <name> <args...>: run, keep the envelope whatever the exit code
  name="$1"; shift
  "$RK" "$@" --json > "$OUT/$name.recorded.json.tmp" || true
  python3 - "$OUT/$name.recorded.json.tmp" "$OUT/$name.recorded.json" "$H" <<'PY'
import json, sys
src, dst, home = sys.argv[1:]
t = open(src).read().replace(home, "~")
v = json.loads(t)
# Host state the throwaway HOME can't hide (the recording machine's own background services) is blanked.
b = v.get("data", {}).get("brainstem")
if isinstance(b, dict) and b.get("keeper"):
    b["keeper"] = None
open(dst, "w").write(json.dumps(v, indent=2, sort_keys=True) + "\n")
PY
  rm -f "$OUT/$name.recorded.json.tmp"
}
rec init init --no-service --no-brainstem
rec rars rars
rec deck-list.empty deck-list
cp "$ROOT"/rappter/deck/*.py.card.Hatchling "$H/.openrappter/rappter/deck/"
first=1
for f in "$H"/.openrappter/rappter/deck/*.py.card.Hatchling; do
  if [ $first = 1 ]; then rec adopt.card adopt "$f"; first=0; else "$RK" adopt "$f" --json >/dev/null; fi
done
rec deck-list deck-list
rec deck-use deck-use Hatchling
rec deck-list.active deck-list
rec deck-use.unknown deck-use Nope
rec log log --limit 10
rec undo undo --last
rec summon.offline summon BADGE GLOW FRIDGE STEAD PULSAR VALOR RUNE
printf 'from agents.basic_agent import BasicAgent\nclass LooseAgent(BasicAgent):\n    def perform(self, **kw):\n        return "hi"\n' > "$H/projects/loose_agent.py"
rec orphans orphans
rec needs needs
rec doctor doctor
rec version version
echo "recorded into $OUT"
