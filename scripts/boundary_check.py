#!/usr/bin/env python3
"""Check only lines added since the merge base of BASE and HEAD for private material."""

import argparse
import os
import re
import subprocess
import sys

GENERIC = {
    "home-path": r"(?:/Users/|/home/|(?i:C:\\{1,2}Users\\{1,2}))[\w.-]+",
    "private-key": r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----",
    "email": r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}",
}
ALLOW = re.compile(
    r"(?i)noreply|^git@github\.com$|@(?:[\w-]+\.)*(?:example|test|invalid|localhost)(?:\.[a-z]+)?$"
    r"|^/Users/(?:runner|you|me|name)$|^/home/(?:runner|user)$"
)
SKIP = re.compile(r"(^|/)(package-lock\.json$|vendor/|node_modules/)")


def rules():
    patterns = [(kind, re.compile(pattern)) for kind, pattern in GENERIC.items()]
    for i, line in enumerate(os.environ.get("BOUNDARY_DENY", "").splitlines(), 1):
        if line.strip():
            patterns.append((f"deny-{i}", re.compile(line.strip())))
    return patterns


def check_diff(diff):
    patterns = rules()
    path, number, hits = "?", 0, 0
    for line in diff.split("\n"):
        if line.startswith("diff --git "):
            number = 0
        elif not number and line.startswith("+++ "):
            path = line[4:].removeprefix("b/").rstrip("\t")
        elif line.startswith("@@"):
            number = int(re.search(r"\+(\d+)", line).group(1))
        elif number and line.startswith("+"):
            if not SKIP.search(path):
                for kind, pattern in patterns:
                    if any(not ALLOW.search(m.group()) for m in pattern.finditer(line[1:])):
                        # Report locations only: never copy private material into CI logs.
                        print(f"{path}:{number} [{kind}]")
                        hits += 1
                        break
            number += 1
    print(f"boundary_check: {hits} finding(s)")
    return 1 if hits else 0


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, epilog="BOUNDARY_DENY adds one regular expression per line."
    )
    parser.add_argument("base", nargs="?", default="origin/main", help="base ref (default: origin/main)")
    args = parser.parse_args()
    base = args.base.strip()
    # A new branch push reports an all-zero "before" sha; fall back to the previous commit.
    if not base or set(base) == {"0"}:
        base = "HEAD~1"
    diff = subprocess.run(
        ["git", "diff", "-U0", "--no-color", f"{base}...HEAD", "--"],
        stdout=subprocess.PIPE, text=True, errors="replace", check=True,
    )
    return check_diff(diff.stdout)


if __name__ == "__main__":
    sys.exit(main())
