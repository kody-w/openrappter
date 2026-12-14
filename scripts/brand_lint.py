#!/usr/bin/env python3
"""Brand lint (brand/FAMILY.md rule 1: credit points down only).

RarKeeper may credit only what is below it: "Built on Brainstem · speaks RAPP". It never names, links to, pictures
or promotes a product built on top of it. This fails when any upper-layer name shows up, case-insensitively, in:
  - every tracked text file and asset in the repo (README, docs, site, brand, template, wrapper, source strings), and
  - what the binary actually says: `help`, `help --json`, `version` and the MCP tools/list descriptions.

It also fails when a "Built on ..." credit names anything other than Brainstem.

Usage: brand_lint.py [--binary target/debug/rar-keeper]
"""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# Products built on top of RarKeeper. Add a name here when a new one appears above it.
UPPER = ["openrappter", "open rappter", "open-rappter"]
SKIP_DIRS = {".git", "target", ".scratch", "node_modules", "__pycache__"}
SELF = {Path(__file__).resolve()}
CREDIT = re.compile(r"\bBuilt on (?!top\b)([A-Z][\w-]*)")

PATTERN = re.compile("|".join(re.escape(n) for n in UPPER), re.I)


def files():
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for f in filenames:
            p = Path(dirpath) / f
            if p.resolve() not in SELF:
                yield p


def check_text(label, text, problems):
    for m in PATTERN.finditer(text):
        line = text.count("\n", 0, m.start()) + 1
        problems.append(f"{label}:{line}: names a product built on top of RarKeeper ({m.group(0)!r})")
    for m in CREDIT.finditer(text):
        what = m.group(1).strip().lower()
        if what not in ("brainstem", "rapp"):
            line = text.count("\n", 0, m.start()) + 1
            problems.append(f"{label}:{line}: credits {m.group(1).strip()!r}; RarKeeper credits only what is below it (Brainstem, RAPP)")


def binary_says(exe):
    out = []
    env = dict(os.environ, RAR_KEEPER_NO_BRAINSTEM="1", RAR_KEEPER_OFFLINE="1")
    for args in (["help"], ["help", "--json"], ["version", "--json"]):
        out.append((" ".join(args), subprocess.run([exe, *args], capture_output=True, text=True, env=env).stdout))
    msgs = "\n".join(json.dumps(m) for m in (
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
    )) + "\n"
    out.append(("mcp tools/list", subprocess.run([exe, "mcp"], input=msgs, capture_output=True, text=True, env=env).stdout))
    return out


def main():
    problems = []
    for p in files():
        data = p.read_bytes()
        rel = p.relative_to(ROOT).as_posix()
        if PATTERN.search(rel):
            problems.append(f"{rel}: the file name names a product built on top of RarKeeper")
        check_text(rel, data.decode("utf-8", "replace"), problems)
    if "--binary" in sys.argv:
        exe = sys.argv[sys.argv.index("--binary") + 1]
        for label, text in binary_says(exe):
            check_text(f"`rar-keeper {label}`", text, problems)
    if problems:
        print("Brand lint failed (brand/FAMILY.md rule 1, credit points down only):")
        print("\n".join(f"  {p}" for p in problems))
        return 1
    print("Brand lint passed: only 'Built on Brainstem', nothing above.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
