#!/usr/bin/env python3
"""Build + lint gate (ADR 0006): no new compiler or clippy warnings. Counts `warning:` lines in clippy's output
(argv[1]) against scripts/warn_baseline.txt; fewer is welcome (lower the baseline in the same change)."""
import pathlib, re, sys
out = pathlib.Path(sys.argv[1]).read_text(errors="replace")
n = len(re.findall(r"^warning: (?!.*generated \d+ warning)", out, re.M))
base = int((pathlib.Path(__file__).parent / "warn_baseline.txt").read_text().split()[0])
print(f"warnings: {n} (baseline {base})")
sys.exit(1 if n > base else 0)
