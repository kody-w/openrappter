#!/usr/bin/env python3
"""Coverage gate (ENGINEERING.md §3, ADR 0005): line coverage on the core modules must be at least 85%.
Usage: cargo llvm-cov --json --summary-only --output-path cov.json && python3 scripts/coverage_gate.py cov.json"""
import json
import sys

CORE = ["rapp.rs", "cards.rs", "face.rs", "mcp.rs", "carry.rs"]
BAR = 85.0
d = json.load(open(sys.argv[1]))
covered = total = 0
for f in d["data"][0]["files"]:
    name = f["filename"].replace("\\", "/").split("src/")[-1]
    if name in CORE:
        line = f["summary"]["lines"]
        covered += line["covered"]
        total += line["count"]
        print(f"  {name:10} {line['percent']:5.1f}%")
pct = 100.0 * covered / max(total, 1)
print(f"core: {pct:.1f}% (bar {BAR}%)")
sys.exit(0 if pct >= BAR else 1)
