#!/usr/bin/env python3
"""Privacy gate: fails when any tracked file holds a personal path, an email, a token or a private name.

Private names are checked by hash, so this public file never spells them out. Run before every push:
    python3 scripts/privacy_check.py            # every file git tracks (or every file, outside git)
    python3 scripts/privacy_check.py FILE ...   # just these files
Exit 0 clean, 1 findings (each printed as path:line: reason).
"""
import hashlib
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# sha256(lowercased token)[:20] of private repo, org and project names that must never appear here.
DENY = {
    "341f9c6431526e5ad3bc", "2081d6ac861152c3dc2a", "9aa72e4fb1ff63e1792b", "0b470093249b8c24ef8e",
    "3cdd5f4f4b1abc61e529", "9d27b501eb8adb2b9e84", "c1785eef6956515e853e", "e07cae87a64e3866540d",
    "02ce6bdc1e1640145c3e", "55c867f880b4f395e541", "d7f579d8f40bd1b153c9", "8c5ed81469a4b9244d94",
    "2379fbc880fc4c09dc2e", "347996217b5c2cf6b4d9",
}
PATTERNS = [
    ("a personal home path", re.compile(r"/(?:Users|home)/(?!<|\$|you\b|runner\b|user\b|me\b|USER\b|example\b)[A-Za-z0-9._-]+")),
    ("a Windows home path", re.compile(r"[A-Za-z]:\\Users\\(?!<|you\b|runneradmin\b|user\b)[A-Za-z0-9._-]+")),
    ("a GitHub token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})")),
    ("an API key", re.compile(r"\b(?:sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[abps]-[A-Za-z0-9-]{10,})")),
    ("a private key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("an email address", re.compile(r"\b[A-Za-z0-9._%+-]+@(?!users\.noreply\.github\.com\b|github\.com\b|example\.(?:com|org)\b)[A-Za-z0-9-]+\.[A-Za-z0-9.-]*[A-Za-z]\b")),
]
TOKEN = re.compile(r"[a-z0-9][a-z0-9_-]*")
SKIP_SUFFIX = {".png", ".jpg", ".gif", ".ico", ".lock"}


def files(args):
    if args:
        return [Path(a).resolve() for a in args]
    r = subprocess.run(["git", "-C", str(ROOT), "ls-files", "-co", "--exclude-standard"], capture_output=True, text=True)
    if r.returncode == 0:
        return [ROOT / f for f in r.stdout.splitlines() if f]
    return [p for p in ROOT.rglob("*") if p.is_file() and ".git" not in p.parts and "target" not in p.parts]


def findings(path):
    try:
        text = path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return []
    out = []
    for n, line in enumerate(text.splitlines(), 1):
        for why, rx in PATTERNS:
            if rx.search(line):
                out.append((n, why))
        low = line.lower()
        words = set(TOKEN.findall(low))
        words |= {p for w in words for p in w.split("_")} | {p for w in words for p in w.split("/")}
        if any(hashlib.sha256(w.encode()).hexdigest()[:20] in DENY for w in words):
            out.append((n, "a private name"))
    return out


def main(argv):
    bad = 0
    for p in files(argv):
        if p.suffix in SKIP_SUFFIX or not p.is_file():
            continue
        for n, why in findings(p):
            bad += 1
            shown = p.relative_to(ROOT) if p.is_relative_to(ROOT) else p.name
            print(f"{shown}:{n}: {why}")
    print("privacy check: clean" if not bad else f"privacy check: {bad} finding(s)")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
