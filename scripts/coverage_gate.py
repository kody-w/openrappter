#!/usr/bin/env python3
"""Unit gate, coverage part (ENGINEERING.md §3): the core modules need at least 85% line coverage.

Reads `cargo llvm-cov --json --summary-only` output (path in argv[1]). Core = the layer modules that talk to the
layers below and keep the person's data: brainstem, keeper, stack, migrate, carry, connect, mcp, cards, rappter, beside.
"""
import json, sys

CORE = ["brainstem.rs", "keeper.rs", "stack.rs", "migrate.rs", "carry.rs", "connect.rs", "mcp.rs", "cards.rs", "rappter.rs", "beside.rs"]
FLOOR = 85.0
data = json.load(open(sys.argv[1]))
files = {f["filename"].replace("\\", "/"): f["summary"]["lines"] for f in data["data"][0]["files"]}
bad, total, covered = [], 0, 0
for m in CORE:
    hit = [v for k, v in files.items() if k.endswith("/src/" + m)]
    if not hit:
        bad.append(f"{m}: no coverage data"); continue
    l = hit[0]
    total += l["count"]; covered += l["covered"]
    print(f"{m:14} {l['percent']:6.1f}%  ({l['covered']}/{l['count']})")
pct = 100.0 * covered / max(total, 1)
print(f"core           {pct:6.1f}%  (floor {FLOOR}%)")
if pct < FLOOR:
    bad.append(f"core line coverage {pct:.1f}% is under {FLOOR}%")
for b in bad:
    print(b)
sys.exit(1 if bad else 0)
