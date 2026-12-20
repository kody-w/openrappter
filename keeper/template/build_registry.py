#!/usr/bin/env python3
"""Builds registry.json from each agent's __manifest__ (read by AST; nothing is run), plus an `orphans` section from
orphans/index.json with every sha256 checked against its file. `python3 build_registry.py --check` fails when
registry.json is out of date."""
import ast
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REQUIRED = ["schema", "name", "version", "display_name", "description", "author", "tags", "category"]


def manifest(path):
    for node in ast.parse(path.read_text()).body:
        if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", "") == "__manifest__":
            return ast.literal_eval(node.value)
    raise ValueError(f"{path}: no __manifest__")


def build():
    agents, errors, orphans = [], [], []
    for path in sorted((ROOT / "agents").glob("@*/*_agent.py")):
        rel = path.relative_to(ROOT).as_posix()
        m = manifest(path)
        missing = [k for k in REQUIRED if k not in m]
        if missing:
            errors.append(f"{rel}: manifest lacks {missing}")
        if m.get("name") != f"{path.parent.name}/{path.stem}":
            errors.append(f"{rel}: manifest name {m.get('name')!r} does not match its path")
        data = path.read_bytes()
        agents.append({**m, "_file": rel, "_sha256": hashlib.sha256(data).hexdigest(), "_bytes": len(data)})
    idx = ROOT / "orphans" / "index.json"
    if idx.exists():
        for o in json.loads(idx.read_text()).get("orphans", []):
            f = ROOT / o["file"]
            if not f.is_file():
                errors.append(f"{o['file']}: in orphans/index.json but missing")
                continue
            sha = hashlib.sha256(f.read_bytes()).hexdigest()
            if sha != o.get("sha256"):
                errors.append(f"{o['file']}: sha256 does not match orphans/index.json")
            orphans.append({"name": o["name"], "_file": o["file"], "_sha256": sha, "source": o.get("source"),
                            "origin": o.get("origin"), "shas": sorted(set(o.get("shas") or [sha]))})
    return {"schema": "rapp-registry/1.1", "version": "1.1.0", "private": True, "agents": agents, "orphans": orphans}, errors


if __name__ == "__main__":
    reg, errors = build()
    for e in errors:
        print("ERROR", e)
    out = ROOT / "registry.json"
    if "--check" in sys.argv:
        try:
            stale = json.loads(out.read_text()) != reg
        except (OSError, ValueError):
            stale = True
        print("registry.json is out of date: run python3 build_registry.py" if stale else "registry.json is current")
        sys.exit(1 if stale or errors else 0)
    out.write_text(json.dumps(reg, indent=2) + "\n")
    print(f"{len(reg['agents'])} agents, {len(reg['orphans'])} filed agents -> registry.json")
    sys.exit(1 if errors else 0)
