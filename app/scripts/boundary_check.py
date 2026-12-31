#!/usr/bin/env python3
"""Refuse added lines that look like private material (docs/PACK-ENGINE.md, "Boundary check").

Usage: boundary_check.py [BASE [HEAD]]   judge lines added since BASE (default origin/main). With no BASE to compare with it fails.
Generic patterns only; BOUNDARY_DENY (one regex per line) adds more without committing them.
"""
import os, re, subprocess, sys

GENERIC = {
    "home-path": r"(?:/Users/|/home/|C:\\\\Users\\\\)[A-Za-z][\w.-]+/",
    "private-key": r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----",
    "email": r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}",
}
ALLOW = re.compile(r"(?i)noreply|@(?:[\w-]+\.)*(?:example|test|invalid|localhost)(?:\.[a-z]+)?\b|/Users/(?:runner|you|me|name)/|/home/(?:runner|user|src)/")
SKIP = re.compile(r"(^|/)(Cargo\.lock|package-lock\.json|vendor/|node_modules/)")


def rules():
    r = [(k, re.compile(v)) for k, v in GENERIC.items()]
    for i, line in enumerate(filter(None, os.environ.get("BOUNDARY_DENY", "").splitlines())):
        r.append((f"deny-{i + 1}", re.compile(line.strip())))
    return r


def main(base, head="HEAD"):
    diff = subprocess.run(["git", "diff", "-U0", "--no-color", f"{base}...{head}"], capture_output=True, text=True,
                          errors="ignore")
    if diff.returncode:
        print(f"boundary_check: nothing was checked, there is no {base} to compare with")
        return 2
    diff = diff.stdout
    path, n, hits = "?", 0, []
    rs = rules()
    for t in diff.splitlines():
        if t.startswith("+++ "):
            path = t[6:] if t.startswith("+++ b/") else t[4:]
        elif t.startswith("@@"):
            m = re.search(r"\+(\d+)", t); n = int(m.group(1)) if m else 0
        elif t.startswith("+"):
            if not SKIP.search(path):
                for kind, rx in rs:
                    m = next((m for m in rx.finditer(t[1:]) if not ALLOW.search(m.group(0))), None)
                    if m:
                        # deny-list hits never echo the pattern or match, only where
                        hits.append(f"{path}:{n} [{kind}]" + ("" if kind.startswith("deny") else f" {m.group(0)}"))
                        break
            n += 1
    for h in hits:
        print(h)
    print(f"boundary_check: {len(hits)} finding(s)")
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main(*(sys.argv[1:3] or ["origin/main"])))
