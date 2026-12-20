#!/usr/bin/env python3
"""Reference: the orphan classification of the Python RarKeeper (1.4.0), kept verbatim so the Rust port can be checked
against it (tests/parity.py). Only the scan and classification are here: noise rules, structural rules, Brainstem
detection, sha256 accounting and grouping. Paths and names private to one machine were removed.

Usage: orphans_ref.py ROOT [ACCOUNTED.json]   (ACCOUNTED: {"shas": [...], "names": [...]}); HOME is the env's HOME."""
import hashlib
import json
import os
import re
import sys
from pathlib import Path

HOME = Path(os.environ["HOME"])


def _is_registry(data):
    try:
        d = json.loads(data)
    except (ValueError, TypeError):
        return None
    if isinstance(d, dict) and str(d.get("schema", "")).startswith("rapp-registry") and isinstance(d.get("agents"), list):
        return d
    return None


# Folders never walked at all (caches, package stores, the system's own): nothing of the owner's lives there.
NEVER_WALK = {".git", "node_modules", "__pycache__", "Library", ".Trash", "site-packages", "venv", ".venv", ".cache",
              "Applications", ".cargo", ".rustup", ".npm", ".pnpm-store", ".gradle", ".m2", ".docker", ".tox",
              ".mypy_cache", ".pytest_cache", ".ruff_cache"}
_RUN_DIR = re.compile(r"^(run|round|gen|trial|attempt|iter)[-_]?\d+$")
_HEX_DIR = re.compile(r"^[0-9a-f]{7,40}$")
_CLIMB = re.compile(r"(^|[-_.])(climb|bench)([-_.]|$)")
# Every rule that makes a file "noise" instead of an orphan, in one place, first match wins. Each gets the parts of
# the path under the scan root and answers True when the file is a copy or a by-product, not something to keep.
NOISE_RULES = [
    ("generated", "made by a generator or a climb run (synth, gens, run1, round-2, worktrees, judged copies)",
     lambda parts: any(p in {"synth", "gens", "generations", "variants", "mutants", "candidates", "worktrees",
                             "judged-worktrees", "runs", "rounds"} or _RUN_DIR.match(p) for p in parts)),
    ("build-output", "build output or a packaged app (target, build, dist, *.app, DerivedData, per-commit builds)",
     lambda parts: any(p in {"target", "build", "dist", "DerivedData", "Build", "Products", ".build"}
                       or p.endswith(".app") or _HEX_DIR.match(p) for p in parts)),
    ("climb-copy", "a working copy inside a climb or bench repo (the product it climbs keeps the real one)",
     lambda parts: any(_CLIMB.search(p) for p in parts[:2])),
    ("tests", "a test, fixture or judge copy",
     lambda parts: any(p in {"tests", "test", "fixtures", "e2e", "testdata", "__tests__", "judge", "judges"}
                       for p in parts)),
    ("ai-scratch", "an AI session's scratch space or sandbox",
     lambda parts: any(p in {"session-state", ".copilot", ".claude", ".codex", ".cursor", ".sbx", ".snap", ".ref",
                             ".work", ".scratch", "scratch", "tmp", "temp"} for p in parts)),
    ("snapshot", "a snapshot, bundle, backup or experiment copy",
     lambda parts: any(p in {"scout", "bundles", "snapshots", "backups", "Backups", "archive", "checkpoints",
                             "experiments", "vendor", "third_party", ".ui-home"}
                       for p in parts)),
]
STRUCTURAL_RULES = [
    ("git-worktree", "inside a linked git worktree: the main checkout holds the real copy"),
    ("inside-rar-checkout", "inside a RAR checkout: the RAR itself accounts for its folder (see rar_unregistered)"),
]
SECRET_TEXT = re.compile(r"(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{24,}"
                         r"|AKIA[0-9A-Z]{16}|xox[abps]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)")
_GUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def _tilde(p):
    s = str(p)
    h = str(HOME)
    return "~" + s[len(h):] if s == h or s.startswith(h + os.sep) else s


def _untilde(s):
    return str(HOME) + s[1:] if s == "~" or s.startswith("~/") else s


def _slug(s):
    s = re.sub(r"[^a-z0-9]+", "-", str(s).lower()).strip("-")
    return s or "misc"


def noise_rule(parts):
    """The id of the first NOISE_RULES entry that matches these path parts, or None."""
    for rid, _why, test in NOISE_RULES:
        if test(parts):
            return rid
    return None


def _rar_root(dirpath, files):
    if "registry.json" not in files:
        return False
    try:
        p = Path(dirpath) / "registry.json"
        return p.stat().st_size < 50_000_000 and _is_registry(p.read_bytes()) is not None
    except OSError:
        return False


def scan(roots=None):
    """Walk the roots (default: home). Returns {"brainstems": [...], "files": [...], "rar_checkouts": {...}}."""
    roots = [Path(r) for r in (roots or [HOME])]
    brainstems, files, rar_roots, wt_roots = [], [], {}, set()
    for root in roots:
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(d for d in dirnames if d not in NEVER_WALK and not d.startswith(".Trash"))
            here = Path(dirpath)
            rel = here.relative_to(root).parts
            if _rar_root(dirpath, filenames):
                rar_roots[str(here)] = here
            if "brainstem.py" in filenames:
                brainstems.append({"path": here, "kind": "kernel", "rel": rel})
            elif here.parent.name == "homes" and _GUID.match(here.name) and (
                    "agents" in dirnames or "memory" in dirnames or "soul.md" in filenames):
                brainstems.append({"path": here, "kind": "synapse-home", "rel": rel})
            if os.path.isfile(os.path.join(dirpath, ".git")):
                wt_roots.add(dirpath)
            for f in sorted(filenames):
                if not f.endswith("_agent.py") or f == "basic_agent.py":
                    continue
                p = here / f
                if p.is_symlink():
                    continue
                files.append({"path": p, "rel": rel + (f,), "root": root})
    return {"brainstems": brainstems, "files": files, "rar_roots": rar_roots, "worktrees": wt_roots}


def _under(path, roots):
    s = str(path)
    return next((r for r in roots if s == r or s.startswith(r + os.sep)), None)


def _repo_of(path, root):
    """The folder a file's source is named after: its git checkout, else the first two folders under the root."""
    for parent in path.parents:
        if (parent / ".git").exists():
            return parent.name
        if parent == root:
            break
    rel = path.relative_to(root).parts[:-1]
    return "-".join(p.lstrip(".") for p in rel[:2]) or "home"


def classify(found, accounted):
    """Sort every file. Returns (rows, brainstems) with plain-JSON values."""
    by_sha, names, _ = accounted
    wt = sorted(found["worktrees"])
    rar_roots = sorted(found["rar_roots"])
    real_bs = []
    for b in found["brainstems"]:
        rule = noise_rule(b["rel"]) or ("git-worktree" if _under(b["path"], wt) else None)
        real_bs.append({"path": b["path"], "kind": b["kind"], "noise": rule})
    bs_roots = sorted((str(b["path"]) for b in real_bs if not b["noise"]), key=len, reverse=True)
    rows = []
    for f in found["files"]:
        p, rel = f["path"], f["rel"]
        row = {"path": _tilde(p), "name": p.name}
        rule = noise_rule(rel[:-1])
        if not rule and _under(p, wt):
            rule = "git-worktree"
        rar_dir = _under(p, rar_roots)
        if not rule and rar_dir:
            rule = "inside-rar-checkout"
            row["rar_checkout"] = _tilde(rar_dir)
        try:
            data = p.read_bytes()
        except OSError:
            continue
        sha = hashlib.sha256(data).hexdigest()
        row["sha256"] = sha
        if sha in by_sha:
            row["status"], row["where"] = "in_rar", sorted(by_sha[sha])
        elif rule:
            row["status"], row["rule"] = "noise", rule
        elif p.name in names:
            row["status"] = "drifted"
        else:
            row["status"] = "orphan"
            row["has_manifest"] = b"__manifest__" in data
            row["secret"] = bool(SECRET_TEXT.search(data.decode("utf-8", "replace")))
        bs = next((b for b in bs_roots if str(p).startswith(b + os.sep)), None)
        row["brainstem"] = _tilde(bs) if bs else None
        row["source"] = _slug(_tilde(bs).replace("~/", "")) if bs else _slug(_repo_of(p, f["root"]))
        rows.append(row)
    brainstems = []
    for b in real_bs:
        mine = [r for r in rows if r.get("brainstem") == _tilde(b["path"])]
        counts = {}
        for r in mine:
            counts[r["status"]] = counts.get(r["status"], 0) + 1
        brainstems.append({"path": _tilde(b["path"]), "kind": b["kind"], "noise": b["noise"], "agents": counts,
                           "agent_list": sorted({(r["name"], r["status"]) for r in mine})})
    return rows, brainstems


def group_orphans(rows):
    """One entry per (source, file name): the copy to keep (most common content, then shortest path) and all copies."""
    groups = {}
    for r in rows:
        if r["status"] == "orphan":
            groups.setdefault((r["source"], r["name"]), []).append(r)
    out = []
    for (source, name), copies in sorted(groups.items(), key=lambda kv: (min(len(c["path"]) for c in kv[1]), kv[0])):
        count = {}
        for c in copies:
            count[c["sha256"]] = count.get(c["sha256"], 0) + 1
        canon = sorted(copies, key=lambda c: (-count[c["sha256"]], len(c["path"]), c["path"]))[0]
        out.append({"name": name, "source": source, "origin": canon["path"], "sha256": canon["sha256"],
                    "brainstem": canon["brainstem"], "has_manifest": canon["has_manifest"],
                    "secret": any(c["secret"] for c in copies),
                    "shas": sorted(count), "copies": [{"path": c["path"], "sha256": c["sha256"]}
                                                       for c in sorted(copies, key=lambda c: c["path"])]})
    # the same content under two sources is one agent: keep the first (shortest path) and fold the other's copies in
    kept, covered = [], {}
    for g in out:
        home = next((covered[s] for s in g["shas"] if s in covered), None)
        if home is not None and set(g["shas"]) <= set(home["shas"]):
            home["copies"] += g["copies"]
            continue
        kept.append(g)
        for s in g["shas"]:
            covered.setdefault(s, g)
    return sorted(kept, key=lambda g: (g["source"], g["name"]))




if __name__ == "__main__":
    root = Path(sys.argv[1])
    acc = json.loads(Path(sys.argv[2]).read_text()) if len(sys.argv) > 2 else {"shas": [], "names": []}
    by_sha = {s: {"fixture"} for s in acc["shas"]}
    rows, brainstems = classify(scan([root]), (by_sha, set(acc["names"]), []))
    groups = group_orphans(rows)
    print(json.dumps({
        "files": sorted([{"path": r["path"], "status": r["status"], **({"rule": r["rule"]} if "rule" in r else {})} for r in rows], key=lambda r: r["path"]),
        "orphans": sorted([{"source": g["source"], "name": g["name"], "origin": g["origin"], "shas": g["shas"]} for g in groups], key=lambda g: (g["source"], g["name"])),
        "brainstems": sorted([{"path": b["path"], "kind": b["kind"], "noise": b["noise"]} for b in brainstems], key=lambda b: b["path"]),
    }, indent=1, sort_keys=True))
