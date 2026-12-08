#!/bin/sh
# Proof: the free app's verifier accepts a real paid pack and refuses it after one byte changes.
#   OPENRAPPTER_PACK_DIR=<folder holding openrappter-paid.zip and paid-manifest.json> scripts/proof-paid-pack.sh
# The pack is built by the private repo's scripts/build-pack.sh; no paid code is in this repo, only its bytes are
# read from that folder. Prints "N of M" and exits non-zero unless all pass.
set -u
dir=${OPENRAPPTER_PACK_DIR:?set OPENRAPPTER_PACK_DIR to the folder with openrappter-paid.zip and paid-manifest.json}
here=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
pass=0; total=0
run() {  # name expect zip manifest
  total=$((total + 1))
  if OPENRAPPTER_PACK_EXPECT=$2 OPENRAPPTER_PACK_ZIP=$3 OPENRAPPTER_PACK_MANIFEST=$4 nice -n 10 cargo test -q --manifest-path "$here/Cargo.toml" --test premium pack_from_env -- --ignored --nocapture >"$work/$total.log" 2>&1; then
    pass=$((pass + 1)); echo "pass  $1: $(grep 'verifier said' "$work/$total.log")"
  else echo "FAIL  $1"; cat "$work/$total.log"; fi
}
zip="$dir/openrappter-paid.zip"; man="$dir/paid-manifest.json"
run "the real pack is accepted" accept "$zip" "$man"

# One byte of the zip changed: refused by the zip's fingerprint.
cp "$zip" "$work/flipped.zip"
python3 -I -c 'import sys; p=sys.argv[1]; b=bytearray(open(p,"rb").read()); b[len(b)//2]^=1; open(p,"wb").write(b)' "$work/flipped.zip"
run "one byte changed in the zip is refused" refuse "$work/flipped.zip" "$man"

# One byte changed inside one file, zip rebuilt, and the zip's own fingerprint dropped from the list:
# refused by the per-file check alone.
mkdir "$work/x" && (cd "$work/x" && unzip -q "$zip")
first=$(cd "$work/x" && find . -type f -name '*.py' | sort | head -1)
python3 -I -c 'import sys; p=sys.argv[1]; b=bytearray(open(p,"rb").read() or b" "); b[0]^=1; open(p,"wb").write(b)' "$work/x/$first"
(cd "$work/x" && zip -q -r "$work/edited.zip" .)
python3 -I -c 'import json,sys; m=json.load(open(sys.argv[1])); m.pop("zip_sha256",None); json.dump(m,open(sys.argv[2],"w"))' "$man" "$work/lax.json"
run "one byte changed in $first is refused" refuse "$work/edited.zip" "$work/lax.json"

echo "$pass of $total"
[ "$pass" = "$total" ]
