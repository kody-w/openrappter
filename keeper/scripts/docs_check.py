#!/usr/bin/env python3
"""Docs gate (ENGINEERING.md §3): a change to a command, flag or contract must update the docs and CHANGELOG in the
same change. Usage: docs_check.py <base-ref>   (compares base...HEAD)"""
import subprocess
import sys

base = sys.argv[1] if len(sys.argv) > 1 else "origin/main"
changed = subprocess.run(["git", "diff", "--name-only", f"{base}...HEAD"], capture_output=True, text=True).stdout.split()
surface = [f for f in changed if f in ("src/commands.rs", "src/main.rs", "src/mcp.rs") or f.startswith("contracts/")]
problems = []
if surface and "CHANGELOG.md" not in changed:
    problems.append(f"{', '.join(surface)} changed the commands or contracts, but CHANGELOG.md didn't change")
if any(f in ("src/commands.rs", "src/main.rs") for f in changed) and not any(f in ("README.md", "AGENTS.md", "SKILL.md", "llms.txt") or f.startswith("docs/") for f in changed):
    if subprocess.run(["git", "diff", f"{base}...HEAD", "--", "src/commands.rs"], capture_output=True, text=True).stdout.count("Spec {") > 0:
        problems.append("a command was added or changed in src/commands.rs; update README.md/AGENTS.md/SKILL.md too")
if problems:
    print("Docs check failed:\n" + "\n".join(f"  - {p}" for p in problems))
    sys.exit(1)
print(f"Docs check passed ({len(changed)} files changed).")
