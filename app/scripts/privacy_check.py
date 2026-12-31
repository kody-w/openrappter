#!/usr/bin/env python3
"""Privacy gate (ENGINEERING.md §3): no personal paths, private repo names, tokens or secrets in files this change adds.

Checks the lines a branch adds against its base (default origin/main), so history from before the gate is judged by
the existing boundary check, and every new line is judged here. Extra private words can come from the
PRIVACY_DENY secret (comma separated). Exit 0 clean, 1 with one line per finding.
"""
import os, re, subprocess, sys

BASE = sys.argv[1] if len(sys.argv) > 1 else "origin/main"
HEAD = sys.argv[2] if len(sys.argv) > 2 else "HEAD"
PATTERNS = [
    (r"(?<![\w}.])/Users/(?!me/|you/|name/|runner/|example/)[a-z][a-z0-9_-]+/", "a personal macOS path"),
    (r"(?<![\w}.])/home/(?!runner|someone|user\b)[a-z][a-z0-9_-]+/", "a personal Linux path"),
    (r"C:\\\\Users\\\\(?!runneradmin)[A-Za-z]", "a personal Windows path"),
    (r"gh[opsu]_[A-Za-z0-9]{20,}", "a GitHub token"),
    (r"github_pat_[A-Za-z0-9_]{20,}", "a GitHub token"),
    (r"sk-[A-Za-z0-9]{24,}", "an API key"),
    (r"-----BEGIN [A-Z ]*PRIVATE KEY-----", "a private key"),
    (r"AKIA(?!ABCDEFGHIJKLMNOP)[0-9A-Z]{16}", "a cloud access key"),
]
DENY = [w.strip() for w in os.environ.get("PRIVACY_DENY", "").split(",") if w.strip()]
SKIP = ("scripts/privacy_check.py", "Cargo.lock")


def added_lines(base):
    diff = subprocess.run(["git", "diff", "--unified=0", f"{base}...{HEAD}"], capture_output=True, text=True, errors="ignore")
    if diff.returncode:
        sys.exit(f"privacy: nothing was checked, there is no {base} to compare with")
    diff = diff.stdout
    path = None
    for line in diff.splitlines():
        if line.startswith("+++ b/"):
            path = line[6:]
        elif line.startswith("+") and not line.startswith("+++") and path and not path.endswith(SKIP):
            yield path, line[1:]


def main():
    bad = []
    for path, line in added_lines(BASE):
        for pat, what in PATTERNS:
            if re.search(pat, line):
                bad.append(f"{path}: {what}: {line.strip()[:100]}")
        for w in DENY:
            if w.lower() in line.lower():
                bad.append(f"{path}: a private word from PRIVACY_DENY")
    for b in bad:
        print(b)
    print(f"privacy: {'clean' if not bad else str(len(bad)) + ' finding(s)'}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
