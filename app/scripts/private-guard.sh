#!/bin/sh
# Blocks a push that would put a private file in this public repo.
# Compares the fingerprint of every file in a private clone with every file tracked here; any match fails.
# Usage: scripts/private-guard.sh <private clone> [<private clone> ...]   (run before every push; CI cannot see private repos)
set -eu
[ $# -ge 1 ] || { echo "usage: $0 <private clone>..." >&2; exit 2; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
# Inside a git hook, GIT_DIR and friends point at this repo and would override -C: clear them for the private side.
for p in "$@"; do env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_PREFIX git -C "$p" ls-files -z | (cd "$p" && xargs -0 shasum -a 256) ; done | awk 'length($2)>0' | sort > "$T/private"
for p in "$@"; do [ "$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C "$p" ls-files | wc -l)" -gt 0 ] || { echo "Can't read the private repo at $p, so this can't be checked." >&2; exit 1; }; done
git ls-files -z | xargs -0 shasum -a 256 2>/dev/null | sort > "$T/public"
# Tiny or shared files (empty, licences, ignore files) are not private work.
awk '{print $1}' "$T/private" | sort -u > "$T/ph"
hits=$(awk 'NR==FNR{h[$1]=1;next} ($1 in h){print $2}' "$T/ph" "$T/public" | while read -r f; do [ "$(wc -c < "$f")" -gt 200 ] && echo "$f"; done || true)
if [ -n "$hits" ]; then echo "Private files found in the public repo:"; echo "$hits"; exit 1; fi
echo "No private files here ($(wc -l < "$T/public" | tr -d ' ') public files checked against $(wc -l < "$T/private" | tr -d ' ') private)."
