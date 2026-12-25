#!/usr/bin/env python3
"""Docs gate (ENGINEERING.md §3): a change to a command, flag or contract updates the docs and CHANGELOG in the same
change. Commands live in src/stack.rs and src/bin/openrappter.rs; contracts in contracts/. Exit 1 when one changed
without CHANGELOG.md (and, for contracts, without the matching doc or test). The newest version in CHANGELOG.md names a card of the product
(docs/cards.md) that it makes truer, and something a person can try: words in quotes, or a command."""
import re, subprocess, sys

BASE = sys.argv[1] if len(sys.argv) > 1 else "origin/main"
SURFACE = ("src/stack.rs", "src/mcp.rs", "src/bin/openrappter.rs", "contracts/")
try:
    changed = subprocess.run(["git", "diff", "--name-only", f"{BASE}...HEAD"], capture_output=True, text=True, check=True).stdout.split()
except subprocess.CalledProcessError:
    changed = subprocess.run(["git", "diff", "--name-only", "HEAD~1"], capture_output=True, text=True).stdout.split()
touched = [f for f in changed if f.startswith(SURFACE)]
bad = []
if touched and "CHANGELOG.md" not in changed:
    bad.append(f"CHANGELOG.md was not updated, but the public surface changed: {', '.join(touched)}")
if any(f.startswith("contracts/") for f in touched) and not any(f.startswith(("tests/", "docs/")) for f in changed):
    bad.append("a contract changed without a test or doc change")


def unheld(changelog, cards):
    """What the newest version there lacks."""
    names = set(re.findall(r"^- \*\*(.+?)\*\*:", cards, re.M))
    newest = re.split(r"^## ", changelog, flags=re.M)[1]
    version, said = newest.split("\n", 1)[0].strip(), re.findall(r'\((?:rival )?card "([^"]+)"', newest)
    out = [f'CHANGELOG {version}: there is no card "{c}" in docs/cards.md' for c in said if c not in names]
    if not said:
        out.append(f'CHANGELOG {version} names no card of docs/cards.md that it makes truer, like (card "One Door")')
    if not re.search(r'"[^"]{4,}"|`[^`]+`', re.sub(r"\([^)]*card [^)]*\)", "", newest)):
        out.append(f"CHANGELOG {version} says nothing a person can try: words to say, or a command")
    return out


if __name__ == "__main__":
    read = lambda f: open(f, encoding="utf-8").read()
    bad += unheld(read("CHANGELOG.md"), read("docs/cards.md"))
for b in bad:
    print(b)
print(f"docs: {'ok' if not bad else str(len(bad)) + ' finding(s)'}")
sys.exit(1 if bad else 0)
