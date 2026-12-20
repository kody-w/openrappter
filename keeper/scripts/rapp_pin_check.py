#!/usr/bin/env python3
"""Pin and drift check for RAPP's card code (kody-w/RAR rapp_sdk.py), which RarKeeper runs unmodified.
Checks the pinned commit's sha256 and, with --upstream, whether main changed the functions RarKeeper calls
(extract_card, mint_card, seed_to_words, words_to_seed) or the seven-word list. Exit 1 on drift."""
import hashlib
import re
import sys
import urllib.request
from pathlib import Path

SRC = (Path(__file__).resolve().parent.parent / "src" / "cards.rs").read_text()
const = lambda n: re.search(rf'pub const {n}: &str = "([^"]+)"', SRC).group(1)
COMMIT, SHA = const("RAPP_SDK_COMMIT"), const("RAPP_SDK_SHA256")
get = lambda ref: urllib.request.urlopen(f"https://raw.githubusercontent.com/kody-w/RAR/{ref}/rapp_sdk.py", timeout=60).read()


def surface(text):
    out = {}
    for fn in ("extract_card", "mint_card", "seed_to_words", "words_to_seed", "forge_seed", "resolve_card_from_seed"):
        m = re.search(rf"^def {fn}\(.*?(?=^def |\Z)", text, re.S | re.M)
        out[fn] = hashlib.sha256(m.group(0).encode()).hexdigest()[:12] if m else None
    m = re.search(r'MNEMONIC_WORDS = """(.*?)"""', text, re.S)
    out["MNEMONIC_WORDS"] = hashlib.sha256(m.group(1).encode()).hexdigest()[:12] if m else None
    return out


pinned = get(COMMIT)
bad = []
if hashlib.sha256(pinned).hexdigest() != SHA:
    bad.append(f"rapp_sdk.py at {COMMIT[:7]} no longer matches its pinned sha256")
if "--upstream" in sys.argv:
    a, b = surface(pinned.decode()), surface(get("main").decode())
    changed = [k for k in a if a[k] != b[k]]
    if changed:
        bad.append(f"upstream main changed what RarKeeper calls: {', '.join(changed)}")
if bad:
    print("RAPP PIN CHECK FAILED\n" + "\n".join(f"  - {x}" for x in bad))
    sys.exit(1)
print(f"RAPP card code pin OK: {COMMIT[:7]}" + (" (upstream surface unchanged)" if "--upstream" in sys.argv else ""))
