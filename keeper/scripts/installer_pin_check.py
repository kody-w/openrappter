#!/usr/bin/env python3
"""Pin and drift check for the Brainstem installer RarKeeper runs (it is never modified, never patched).

Checks, at the pinned commit (and with --upstream, also on the installer's main branch):
  - install.sh / install.ps1 match their recorded sha256 (pinned commit only);
  - install.sh still asks no questions (read_input is defined but never called), so it runs headless;
  - install.sh still takes `--version <tag>`, and the pinned Brainstem tag still exists (tags are reinstallable forever).
Reads the pins from src/brainstem.rs. Exit 1 with a plain list of what changed; the nightly drift watch turns that into
an issue in this repo."""
import hashlib
import json
import re
import sys
import urllib.request
from pathlib import Path

SRC = (Path(__file__).resolve().parent.parent / "src" / "brainstem.rs").read_text()
const = lambda n: re.search(rf'pub const {n}: &str = "([^"]+)"', SRC).group(1)
COMMIT, SH, PS1, TAG = const("INSTALLER_COMMIT"), const("INSTALLER_SH_SHA256"), const("INSTALLER_PS1_SHA256"), const("BRAINSTEM_TAG")
REPO = "kody-w/rapp-installer"


def get(url):
    with urllib.request.urlopen(url, timeout=60) as r:
        return r.read()


def raw(ref, name):
    return get(f"https://raw.githubusercontent.com/{REPO}/{ref}/{name}")


def headless_problems(text, where):
    out = []
    calls = [l for l in text.splitlines() if re.search(r"\bread_input\b", l) and "read_input()" not in l and not l.strip().startswith("#")]
    reads = [l for l in text.splitlines() if re.search(r"^\s*read\s+-p\b", l) and "read_input" not in text[:0]]
    if calls:
        out.append(f"{where}: install.sh now calls read_input (it would ask questions): {calls[:2]}")
    if "--version)" not in text:
        out.append(f"{where}: install.sh no longer takes --version <tag>")
    return out


def main():
    bad = []
    sh = raw(COMMIT, "install.sh")
    if hashlib.sha256(sh).hexdigest() != SH:
        bad.append(f"install.sh at {COMMIT[:7]} no longer matches its pinned sha256")
    if hashlib.sha256(raw(COMMIT, "install.ps1")).hexdigest() != PS1:
        bad.append(f"install.ps1 at {COMMIT[:7]} no longer matches its pinned sha256")
    bad += headless_problems(sh.decode(), f"pinned {COMMIT[:7]}")
    try:
        get(f"https://api.github.com/repos/{REPO}/git/ref/tags/{TAG}")
    except Exception as e:
        bad.append(f"the pinned Brainstem tag {TAG} is gone ({e})")
    if "--upstream" in sys.argv:
        bad += headless_problems(raw("main", "install.sh").decode(), "upstream main")
        try:
            tags = [t["ref"].rsplit("/", 1)[1] for t in json.loads(get(f"https://api.github.com/repos/{REPO}/git/matching-refs/tags/brainstem-v"))]
            print(f"Upstream brainstem tags: {', '.join(tags[-5:])}")
        except Exception:
            pass
    if bad:
        print("INSTALLER PIN CHECK FAILED")
        print("\n".join(f"  - {b}" for b in bad))
        return 1
    print(f"Installer pin OK: {COMMIT[:7]} (sha256 matches), headless, --version works, {TAG} exists.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
