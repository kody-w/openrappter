#!/usr/bin/env python3
"""Parity: the Rust `rar-keeper orphans` and the Python reference (reference/orphans_ref.py) classify the same fixture
tree identically: every file's status and noise rule, the orphan groups (source, name, kept copy, shas) and the
Brainstems found. Usage: tests/parity.py [path/to/rar-keeper]"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BIN = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "target" / "debug" / "rar-keeper"
HOME = ROOT / "target" / "parity-home"
AGENT = "from agents.basic_agent import BasicAgent\n__manifest__ = {{'name': '@me/{n}'}}\nclass A(BasicAgent):\n    def perform(self, **k):\n        return '{n} {v}'\n"

TREE = {
    "src/app/agents/weather_agent.py": ("weather_agent", 1),
    "src/app/agents/notes_agent.py": ("notes_agent", 1),
    "src/other/notes_agent.py": ("notes_agent", 1),            # same content elsewhere: folded into one agent
    "src/other/notes2/notes_agent.py": ("notes_agent", 2),     # different content, same name
    "src/proj/synth/gen_agent.py": ("gen_agent", 1),           # generated
    "src/proj/run3/r_agent.py": ("r_agent", 1),                # generated (run dir)
    "src/proj/target/b_agent.py": ("b_agent", 1),              # build output
    "src/thing-climb/work/c_agent.py": ("c_agent", 1),         # climb copy
    "src/lib/tests/t_agent.py": ("t_agent", 1),                # tests
    "src/x/.scratch/s_agent.py": ("s_agent", 1),               # ai scratch
    "src/y/backups/k_agent.py": ("k_agent", 1),                # snapshot
    "src/y/deadbeef12/h_agent.py": ("h_agent", 1),             # per-commit build
    ".brainstem/src/rapp_brainstem/agents/hello_agent.py": ("hello_agent", 1),
    ".brainstem/src/rapp_brainstem/agents/basic_agent.py": ("basic_agent", 1),   # never counted
    "Documents/homes/0f8b2c1e-1111-4222-8333-944455556666/agents/home_agent.py": ("home_agent", 1),
    "src/filed/kept_agent.py": ("kept_agent", 1),              # already in a RAR (by sha)
    "src/somerar/agents/@me/r1_agent.py": ("r1_agent", 1),     # inside a RAR checkout
    "src/wt/a_agent.py": ("a_agent", 1),                       # inside a linked worktree
}


def build():
    shutil.rmtree(HOME, ignore_errors=True)
    for rel, (n, v) in TREE.items():
        p = HOME / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(AGENT.format(n=n, v=v))
    (HOME / ".brainstem/src/rapp_brainstem/brainstem.py").write_text("# kernel\n")
    (HOME / "src/somerar/registry.json").write_text(json.dumps({"schema": "rapp-registry/1.1", "agents": []}))
    (HOME / "src/wt/.git").write_text("gitdir: elsewhere\n")
    kept = hashlib.sha256((HOME / "src/filed/kept_agent.py").read_bytes()).hexdigest()
    (HOME / "acc.json").write_text(json.dumps({"shas": [kept], "names": []}))
    state = HOME / ".rar-keeper"
    state.mkdir(exist_ok=True)
    (state / "adopted.json").write_text(json.dumps({"shas": {kept: "fixture"}}))
    (state / "config.json").write_text(json.dumps({"brainstem": {"url": "http://127.0.0.1:9", "supervise": False}}))


def norm(files, orphans, brainstems):
    return {
        "files": sorted(({"path": f["path"], "status": f["status"], **({"rule": f["rule"]} if f.get("rule") else {})} for f in files), key=lambda r: r["path"]),
        "orphans": sorted(({"source": g["source"], "name": g["name"], "origin": g["origin"], "shas": sorted(g["shas"])} for g in orphans), key=lambda g: (g["source"], g["name"])),
        "brainstems": sorted(({"path": b["path"], "kind": b["kind"], "noise": b.get("noise")} for b in brainstems), key=lambda b: b["path"]),
    }


def main():
    build()
    env = dict(os.environ, HOME=str(HOME), RAR_KEEPER_OFFLINE="1", RAR_KEEPER_NO_BRAINSTEM="1")
    env.pop("RAR_KEEPER_STATE", None)
    py = json.loads(subprocess.run([sys.executable, str(ROOT / "reference/orphans_ref.py"), str(HOME), str(HOME / "acc.json")],
                                   capture_output=True, text=True, env=env, check=True).stdout)
    rs = json.loads(subprocess.run([str(BIN), "orphans", "--roots", str(HOME), "--json"], capture_output=True, text=True, env=env).stdout)["data"]
    a = norm(py["files"], py["orphans"], py["brainstems"])
    b = norm(rs["files"], rs["orphans"], rs["brainstem_list"])
    if a != b:
        for k in a:
            if a[k] != b[k]:
                print(f"PARITY MISMATCH in {k}:\n  python: {json.dumps(a[k], indent=1)}\n  rust:   {json.dumps(b[k], indent=1)}")
        return 1
    statuses = sorted({f["status"] for f in a["files"]})
    print(f"Parity OK: {len(a['files'])} files ({', '.join(statuses)}), {len(a['orphans'])} orphan agents, {len(a['brainstems'])} Brainstems, identical.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
