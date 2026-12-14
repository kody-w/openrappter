#!/usr/bin/env python3
"""Pin check for the Brainstem installer RarKeeper drives (it is never modified).

Fails loudly when:
  - the pinned install.sh / install.ps1 at INSTALLER_COMMIT no longer match their recorded sha256, or
  - the lines that can ask a question (read -p / read_input "..." / Read-Host) differ from INSTALLER_PROMPT_LINES,
    in the pinned file or (with --upstream) on the installer's main branch, so the scripted answers are revisited
    before anyone re-pins.

Reads the pins from src/brainstem.rs so there is one source of truth."""
import hashlib
import re
import sys
import urllib.request
from pathlib import Path

SRC = (Path(__file__).resolve().parent.parent / "src" / "brainstem.rs").read_text()


def const(name):
    return re.search(rf'pub const {name}: &str = "([^"]+)"', SRC).group(1)


COMMIT = const("INSTALLER_COMMIT")
SH = const("INSTALLER_SH_SHA256")
PS1 = const("INSTALLER_PS1_SHA256")
PROMPTS = sorted(s.encode().decode("unicode_escape") for s in re.findall(r'"((?:[^"\\]|\\.)*)"', re.search(r"INSTALLER_PROMPT_LINES: &\[&str\] = &\[(.*?)\];", SRC).group(1)))
ASKS = re.compile(r"\bread\s+-p\b|\bread_input\s+\"|Read-Host")


def fetch(ref, name):
    url = f"https://raw.githubusercontent.com/kody-w/rapp-installer/{ref}/{name}"
    with urllib.request.urlopen(url, timeout=60) as r:
        return r.read()


def prompt_lines(text):
    return sorted(l.strip() for l in text.splitlines() if ASKS.search(l) and not l.strip().startswith("#") and "()" not in l)


def main():
    bad = []
    sh = fetch(COMMIT, "install.sh")
    if hashlib.sha256(sh).hexdigest() != SH:
        bad.append(f"install.sh at {COMMIT[:7]} no longer matches its pinned sha256")
    if hashlib.sha256(fetch(COMMIT, "install.ps1")).hexdigest() != PS1:
        bad.append(f"install.ps1 at {COMMIT[:7]} no longer matches its pinned sha256")
    got = prompt_lines(sh.decode())
    if got != PROMPTS:
        bad.append(f"the pinned install.sh asks different questions than RarKeeper answers:\n    expected {PROMPTS}\n    found    {got}")
    if "--upstream" in sys.argv:
        up = prompt_lines(fetch("main", "install.sh").decode())
        if up != PROMPTS:
            bad.append(f"upstream install.sh (main) now asks different questions; update INSTALLER_ANSWERS before re-pinning:\n    expected {PROMPTS}\n    found    {up}")
    if bad:
        print("INSTALLER PIN CHECK FAILED")
        print("\n".join(f"  - {b}" for b in bad))
        return 1
    print(f"Installer pin OK: {COMMIT[:7]}, sha256 matches, prompts unchanged {PROMPTS}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
