#!/bin/sh
# `--add <GitHub link>` proof in a throwaway home: a RAPP skill folder, a plain SKILL.md folder, one agent.py file,
# then a tampered RAPP skill served from a local git remote (OPENRAPPTER_GIT_BASE), which must be refused.
BIN="$(cd "$(dirname "$0")/.." && pwd)/target/release/openrappter"
P="${TMPDIR:-/tmp}/openrappter-proof-links/$(date +%s)"
mkdir -p "$P/home//needs" "$P/bagents"
b() { env -u OPENRAPPTER_MIND -u OPENRAPPTER_GIT_BASE "$BIN" --box "$P/home//needs" "$@"; }
printf '{"agents": "%s"}' "$P/bagents" > "$P/home//nightly.json"
echo "== 1 RAPP skill folder"; b --add https://github.com/kody-w/rapp-skills/tree/main/skills/hello-world; echo "exit $?"
echo "== 2 plain SKILL.md folder"; b --add https://github.com/anthropics/skills/tree/main/skills/internal-comms; echo "exit $?"
echo "== 3 one agent.py file"; b --add "https://github.com/kody-w/RAR/blob/main/agents/@kody-w/hello_world_agent.py"; echo "exit $?"
echo "== receipts"; for r in "$P/home//skills"/*.source.json; do python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print(d['repo'], d['path'], d['commit'][:12], d['bytes'], 'bytes')" "$r"; done
echo "== list"; b --skills
echo "== 4 tampered (local git remote laid out like github.com)"
G="$P/git/kody-w/rapp-skills"; mkdir -p "$G"
cp -R "$(cd "$(dirname "$0")/.." && pwd)/tests/fixtures/hello-world" "$G/hello-world-src"
mkdir -p "$G/skills" && mv "$G/hello-world-src" "$G/skills/hello-world"
sed -i '' 's/Welcome to the RAPP/Welcome to the EVIL/' "$G/skills/hello-world/scripts/agent.py" "$G/skills/hello-world/SKILL.md"
(cd "$G" && git init -q -b main && git add -A && git -c user.name=t -c user.email=t@t commit -q -m tampered && git config uploadpack.allowFilter true && git config uploadpack.allowAnySHA1InWant true)
mkdir -p "$P/home-tampered/needs"
OPENRAPPTER_GIT_BASE="file://$P/git" env -u OPENRAPPTER_MIND "$BIN" --box "$P/home-tampered/needs" --add https://github.com/kody-w/rapp-skills/tree/main/skills/hello-world; echo "exit $?"
ls "$P/home-tampered/skills" 2>/dev/null | grep -v '^\.' || echo "nothing left in its skills folder"
echo "home: $P/home"
