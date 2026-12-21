"""Find disk exhaust and request approval. Only settle() can move anything.

tidy/rules.json overrides individual DEFAULTS keys. Paths are home-relative;
only the final component may be a glob. Use [] to disable a kind.
"""

from __future__ import annotations

import argparse
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
import json
import logging
import os
from pathlib import Path
import plistlib
import shlex
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import uuid

from openrappter import needs


DAY = 86400
GB = 1_000_000_000
LSOF = "/usr/sbin/lsof"
TOOLS = {".copilot/session-state": "copilot-cli", ".claude/projects": "claude-code",
         ".codex/sessions": "codex"}
DEV_CACHES = ("Library/Developer/Xcode/DerivedData", "Library/Developer/CoreSimulator/Caches")
DEPENDENCIES = {"node_modules", ".venv", "venv"}
DEFAULTS = {
    "ai-exhaust": list(TOOLS),
    "cache": ["Library/Caches", ".cache", ".npm/_cacache", *DEV_CACHES],
    "duplicate": ["Downloads"],
    "refetchable": [".ollama/models", ".rapp/mirror*", ".rapp/hub"],
    "stale": ["*"],
    "stale_days": 7, "stale_gb": 1, "budget_seconds": 20, "free_percent": 20,
}
WHY = {
    "cache": "Rebuildable cache. Move it to Trash; applications can regenerate it.",
    "duplicate": "Move only this old duplicate to Trash. An identical download stays at ",
    "refetchable": "Local models or mirrors. Move to Trash; they can be downloaded again.",
    "ai-exhaust": "AI session history. Lungs shelves sessions and releases only verified old copies.",
    "stale": "Inactive folder, possibly unique. Cold storage requires a verified shelf copy.",
    "only-here-git": "Git work that exists only here stays put. Everything else goes to the shelf.",
    "released-trash": "Permanently delete only the listed cold-storage copies older than seven days.",
}
ERRORS = (OSError, ValueError, subprocess.SubprocessError, needs.NeedError)
LOG = logging.getLogger("openrappter.tidy")


def _root():
    return Path(os.getenv("TIDY_HOME_ROOT") or Path.home()).expanduser().resolve()


def _home():
    return Path(os.getenv("OPENRAPPTER_HOME") or "~/.openrappter").expanduser().resolve()


def _load(name):
    path = _home() / "tidy" / (name + ".json")
    try:
        data = json.loads(path.read_bytes())
    except FileNotFoundError:
        return {}
    if not isinstance(data, dict):
        raise ValueError(f"Expected an object in {path}")
    return data


def _save(name, data):
    folder = _home() / "tidy"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    needs._write(folder / (name + ".json"), json.dumps(data, allow_nan=False).encode())


@contextmanager
def _lock(name):
    import fcntl

    folder = _home() / "tidy"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (folder / (name + ".lock")).open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def _rules():
    rules = {**DEFAULTS, **_load("rules")}
    for key, default in DEFAULTS.items():
        value = rules[key]
        if isinstance(default, list):
            if not isinstance(value, list) or not all(isinstance(p, str) for p in value):
                raise ValueError(f"{key} must be a list of paths")
        elif type(value) not in (int, float) or not 0 <= value < float("inf"):
            raise ValueError(f"Invalid {key}")
    return rules


def _overlap(a, b):
    return a == b or a in b.parents or b in a.parents


def _sensitive(name):
    name = name.casefold()
    return (any(word in name for word in ("credential", "secret", "token", "keychain"))
            or name in {".env", ".ssh", ".gnupg", ".aws", ".netrc", ".npmrc", "id_rsa", "id_ed25519"}
            or name.startswith(".env.") or name.endswith((".pem", ".key", ".p12", ".pfx")))


class _Skip(ValueError):
    pass


def _grouped(path, kind):
    return kind == "cache" and str(path.relative_to(_root())) in (".cache", "Library/Caches")


def _dependency(path, kind):
    return kind == "cache" and path.name in DEPENDENCIES


def _check_path(path, root, decisions, *, child=False, group=False):
    rel = path.relative_to(root)
    if not rel.parts or ".." in rel.parts or any(map(_sensitive, rel.parts)):
        raise _Skip("sensitive name")
    for other, until in decisions.items():
        if _overlap(path, Path(other)) and not (group and path in Path(other).parents):
            if until == "keep":
                raise _Skip("kept")
            if until > time.time():
                raise _Skip("snoozed")
    top = rel.parts[0].casefold()
    if top in {"documents", "desktop", "pictures", "movies", "music", ".ssh",
               ".gnupg", ".config", ".openrappter", ".trash", "public", "dropbox", "onedrive"}:
        raise _Skip("personal folder")
    if top == "downloads" and not (child and len(rel.parts) == 2 and path.is_file()):
        raise _Skip("personal folder")
    if (top == "library" and rel.parts[:2] != ("Library", "Caches")
            and str(rel) not in DEV_CACHES):
        raise _Skip("personal folder")
    if rel.parts == ("Library", "Caches", "ms-playwright") or path.name == ".git":
        raise _Skip("personal folder")
    if not path.exists():
        raise _Skip("not found")
    if (path.resolve() != path or path.is_mount()
            or not (path.is_dir() or child and path.is_file())):
        raise _Skip("personal folder")


def _targets(rules, decisions, skipped):
    root = _root()
    held = [_home(), root / ".openrappter", root / ".exhaust-keys-repo", *root.glob(".lungs*")]
    if _lungs().exists():
        held.append(_lungs().resolve())
    if os.getenv("LUNGS_PACKS"):
        held.append(Path(os.environ["LUNGS_PACKS"]).expanduser().resolve())
    wildhaven = root / "Wildhaven"
    if wildhaven.is_dir() and not wildhaven.is_symlink():
        held.extend(wildhaven.glob("lungs*"))
        held.extend(wildhaven.glob("exhaust*"))
    needs_dir = Path(os.getenv("OPENRAPPTER_NEEDS_DIR") or _home() / "needs").expanduser().resolve()
    targets = {}
    ancestors = set()
    for kind in ("ai-exhaust", "cache", "refetchable", "duplicate", "stale"):
        for pattern in sorted(rules[kind], key=lambda p: len(Path(p.removeprefix("~/")).parts)):
            rel = Path(pattern.removeprefix("~/"))
            if kind == "duplicate" and rel != Path("Downloads"):
                raise ValueError("Duplicate checks are restricted to Downloads")
            if rel.is_absolute() or ".." in rel.parts or not rel.name or rel.name == "**":
                raise ValueError(f"Invalid Tidy path: {pattern}")
            parent = root / rel.parent
            matches = list(parent.glob(rel.name)) if parent.is_dir() and parent.resolve() == parent else []
            if not matches:
                skipped[str(root / rel)] = "not found"
            for path in matches:
                if path in targets or (kind == "stale" and path.is_file()):
                    continue
                try:
                    if any(_overlap(path, other) for other in held):
                        raise _Skip("cold storage's own work area")
                    if kind == "duplicate":
                        if path.resolve() != path or not path.is_dir() or path.is_mount():
                            raise _Skip("personal folder")
                    else:
                        _check_path(path, root, decisions, group=_grouped(path, kind) or kind == "stale")
                    if _overlap(path, needs_dir):
                        skipped[str(path)] = "personal folder"
                        continue
                    if path in ancestors or any(p in targets for p in path.parents):
                        continue
                except _Skip as exc:
                    skipped[str(path)] = str(exc)
                    continue
                if kind == "ai-exhaust" and str(path.relative_to(root)) not in TOOLS:
                    raise ValueError(f"No lungs tool for {path}")
                if kind == "stale" and path.name in DEPENDENCIES:
                    if not rules["cache"]:
                        continue
                    targets[path] = "cache"
                else:
                    targets[path] = kind
                ancestors.update(path.parents)
    return targets


def _open_files():
    out = subprocess.run([LSOF, "-Fn"], capture_output=True, timeout=60, check=True)
    opened = set()
    for line in os.fsdecode(out.stdout).splitlines():
        if line.startswith("n/"):
            path = Path(line[1:])
            opened.add(path)
            opened.update(path.parents)
    return opened


def _git_state(path):
    """Record both tips; None means local work or no verifiable upstream."""
    for args in (("status", "--porcelain", "--untracked-files=all"),
                 ("rev-list", "@{u}..HEAD")):
        proc = subprocess.run(["git", "--no-optional-locks", "-C", str(path), *args],
                              timeout=10, capture_output=True)
        if proc.returncode or proc.stdout:
            return None
    return subprocess.check_output(
        ["git", "-C", str(path), "rev-parse", "HEAD", "@{u}"], timeout=10, text=True
    ).splitlines()


def _measure(path, budget, cached, *, dependencies=None):
    """Bound size/mtime sampling; never infer safety from a partial sample."""
    st = path.stat()
    identity = [st.st_dev, st.st_ino]
    now = time.time()
    reuse = (budget is not None and cached.get("identity") == identity
             and not cached["partial"] and 0 <= now - cached["at"] < DAY / 4)
    size = cached["bytes"] if reuse else (st.st_size if stat.S_ISREG(st.st_mode) else 0)
    partial = sensitive = False
    git = {}
    if (path / ".git").exists():
        git[str(path)] = _git_state(path)
    # Age = the newest of the user's own files. Folder times and git's bookkeeping (.git/index,
    # FETCH_HEAD touched by background fetches) would make an untouched repo look busy forever.
    newest = st.st_mtime if stat.S_ISREG(st.st_mode) else None
    deadline = time.monotonic() + budget if budget is not None else None
    pending = [(path, False)] if stat.S_ISDIR(st.st_mode) else []
    while pending:
        folder, bookkeeping = pending.pop()
        with os.scandir(folder) as entries:
            for entry in entries:
                sensitive |= _sensitive(entry.name)
                if entry.name == ".git" and str(folder) not in git:
                    git[str(folder)] = _git_state(folder)
                in_git = bookkeeping or entry.name == ".git"
                info = entry.stat(follow_symlinks=False)
                if stat.S_ISDIR(info.st_mode):
                    if info.st_dev != st.st_dev:
                        raise _Skip("personal folder")
                    if dependencies is not None and not in_git and entry.name in DEPENDENCIES:
                        dependencies.append(Path(entry.path))
                    else:
                        pending.append((Path(entry.path), in_git))
                elif stat.S_ISREG(info.st_mode):
                    if not in_git and (newest is None or info.st_mtime > newest):
                        newest = info.st_mtime
                    if not reuse:
                        size += info.st_size
                if deadline is not None and time.monotonic() >= deadline:
                    partial = True
                    pending.clear()
                    break
    if newest is None or newest <= 0:
        newest = st.st_mtime if st.st_mtime > 0 else now
    return {"identity": identity, "at": cached["at"] if reuse else now,
            "bytes": size, "partial": partial, "newest": newest,
            "sensitive": sensitive, "git": git}


def _candidate(path, kind, rules, opened, sizes, *, approved=None, dependencies=None):
    if kind != "ai-exhaust" and path in opened:
        raise _Skip("open files")
    key = str(path)
    budget = rules["budget_seconds"] if approved is None else None
    info = _measure(path, budget, sizes.get(key, {}), dependencies=dependencies)
    if dependencies:
        raise _Skip("checking dependencies separately")
    root = _root()
    for parent in path.parents:
        if (parent / ".git").exists():
            info["git"][str(parent)] = _git_state(parent)
        if parent == root:
            break
    if approved is not None:
        if info["identity"] != approved["identity"]:
            raise _Skip("folder changed")
        if info["git"] != approved.get("git", {}):
            raise _Skip("git state changed")
    sizes[key] = info
    age = max(0, (time.time() - info["newest"]) / DAY)
    action = "trash" if kind in ("cache", "refetchable", "duplicate") else "cold-store"
    if kind != "ai-exhaust" and info["sensitive"]:
        raise _Skip("sensitive name")
    dependency = _dependency(path, kind)
    developer = str(path.relative_to(root)) in DEV_CACHES
    if (developer or kind == "duplicate") and info["git"]:
        raise _Skip("git work")
    if action == "trash" and (approved is not None or dependency) and None in info["git"].values():
        raise _Skip("local git work")
    if dependency:
        if info["partial"] or age <= rules["stale_days"]:
            raise _Skip("too recent or incomplete")
        for repo in info["git"]:
            if Path(repo) not in path.parents:
                raise _Skip("nested git work")
            tracked = subprocess.check_output(
                ["git", "-C", repo, "ls-files", "--", str(path)], timeout=10)
            if tracked:
                raise _Skip("tracked dependencies")
    if not info["bytes"] or (kind == "stale" and info["bytes"] <= rules["stale_gb"] * GB):
        raise _Skip("too small")
    if kind == "stale":
        local_git = None in info["git"].values()
        # A sampled scan is good enough to SUGGEST; settle() re-checks the whole tree before acting.
        if age <= rules["stale_days"]:
            raise _Skip("active git work" if local_git else "too recent")
        if local_git:
            kind, action = "only-here-git", "Cold-store the rest"
    return dict(info, path=key, kind=kind, action=action, days=int(age))


def _download(path, decisions, opened):
    if path.parent != _root() / "Downloads" or path.name.startswith("."):
        raise _Skip("not a download")
    if path.suffix.casefold() in {".part", ".download", ".crdownload", ".tmp"}:
        raise _Skip("unfinished download")
    if path in opened:
        raise _Skip("open files")
    _check_path(path, _root(), decisions, child=True)
    st = path.lstat()
    if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1 or not st.st_size:
        raise _Skip("not a standalone file")
    return st


def _digest(path, st, deadline):
    digest = hashlib.sha256()
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        if not os.path.samestat(st, os.fstat(stream.fileno())):
            raise _Skip("download changed")
        while True:
            if deadline is not None and time.monotonic() >= deadline:
                raise _Skip("download comparison budget exhausted")
            block = stream.read(1024 * 1024)
            if not block:
                break
            digest.update(block)
        after = os.fstat(stream.fileno())
    if not os.path.samestat(st, after) or st.st_ctime_ns != after.st_ctime_ns:
        raise _Skip("download changed")
    return digest.hexdigest()


def _duplicates(folder, rules, decisions, opened, skipped):
    deadline = time.monotonic() + rules["budget_seconds"]
    by_size = {}
    with os.scandir(folder) as entries:
        for entry in entries:
            if time.monotonic() >= deadline:
                skipped[str(folder)] = "download comparison budget exhausted"
                break
            try:
                if entry.is_file(follow_symlinks=False):
                    st = entry.stat(follow_symlinks=False)
                    if st.st_size and st.st_nlink == 1:
                        by_size.setdefault(st.st_size, []).append((Path(entry.path), st.st_mtime_ns))
            except OSError as exc:
                skipped[entry.path] = str(exc)
    cutoff = time.time() - rules["stale_days"] * DAY
    for files in by_size.values():
        if len(files) < 2 or all(mtime >= cutoff * 1e9 for _, mtime in files):
            continue
        keep = {}
        for path, _ in sorted(files, key=lambda pair: (-pair[1], len(pair[0].name), pair[0])):
            if time.monotonic() >= deadline:
                skipped[str(folder)] = "download comparison budget exhausted"
                return
            try:
                st = _download(path, decisions, opened)
                digest = _digest(path, st, deadline)
                if digest not in keep:
                    keep[digest] = path
                    continue
                if st.st_mtime >= cutoff or st.st_mtime <= 0:
                    continue
                item = _candidate(path, "duplicate", rules, opened, {})
                if item["identity"] != [st.st_dev, st.st_ino]:
                    raise _Skip("download changed")
                yield dict(item, original=str(keep[digest]), digest=digest)
            except ERRORS as exc:
                skipped[str(path)] = str(exc)


def _disk():
    usage = shutil.disk_usage("/")
    return {"free": usage.free, "total": usage.total, "free_percent": 100 * usage.free / usage.total}


def _released(path, decisions):
    trash = _root() / ".Trash"
    if (path.parent != trash or not path.name.startswith("lungs-released-")
            or path.resolve() != path or not path.is_dir() or path.is_mount()):
        raise _Skip("unsafe Trash entry")
    st = path.lstat()
    if st.st_mtime >= time.time() - 7 * DAY:
        raise _Skip("too recent")
    until = decisions.get(str(path), 0)
    if until == "keep" or until > time.time():
        raise _Skip("kept or snoozed")
    return [st.st_dev, st.st_ino, st.st_mtime_ns]


def scan():
    rules = _rules()
    sizes = _load("sizes")
    decisions = _load("decisions")
    opened = _open_files()
    found = []
    skipped = {}
    for path, kind in _targets(rules, decisions, skipped).items():
        group = _grouped(path, kind)
        try:
            if kind == "duplicate":
                found.extend(_duplicates(path, rules, decisions, opened, skipped))
                continue
            children = list(path.iterdir()) if group else [path]
            st = path.stat()
        except OSError as exc:
            LOG.warning("Skipping %s: %s", path, exc)
            skipped[str(path)] = "not found"
            continue
        caches = []
        if not children:
            skipped[str(path)] = "too small"
        dependencies = []
        for child in children:
            try:
                if group:
                    _check_path(child, _root(), decisions, child=True)
                item = _candidate(child, kind, rules, set() if group else opened, sizes,
                                  dependencies=dependencies if kind == "stale" else None)
                if kind == "stale":
                    _check_path(child, _root(), decisions)
            except _Skip as exc:
                skipped[str(child)] = str(exc)
                continue
            except (OSError, subprocess.SubprocessError) as exc:
                LOG.warning("Skipping %s: %s", child, exc)
                skipped[str(child)] = "not found"
                continue
            if group:
                caches.append(item)
            else:
                found.append(item)
        for dep in dependencies if rules["cache"] else ():
            try:
                _check_path(dep, _root(), decisions)
                found.append(_candidate(dep, "cache", rules, opened, sizes))
            except ERRORS as exc:
                skipped[str(dep)] = str(exc)
        if caches:
            found.append(dict(path=str(path), identity=[st.st_dev, st.st_ino], kind=kind, action="trash",
                              children=caches, days=min(c["days"] for c in caches),
                              bytes=sum(c["bytes"] for c in caches),
                              partial=any(c["partial"] for c in caches)))
    trash = _root() / ".Trash"
    copies = []
    if trash.is_dir() and trash.resolve() == trash:
        for path in trash.glob("lungs-released-*"):
            try:
                identity = _released(path, decisions)
                info = _measure(path, rules["budget_seconds"], {})
                copies.append(dict(path=str(path), identity=identity, bytes=info["bytes"],
                                   partial=info["partial"]))
            except ERRORS as exc:
                skipped[str(path)] = str(exc)
    if copies:
        found.append(dict(path=str(trash), kind="released-trash", action="empty", children=copies,
                          bytes=sum(c["bytes"] for c in copies), partial=any(c["partial"] for c in copies)))
    _save("sizes", sizes)
    return dict(_disk(), candidates=sorted(found, key=lambda item: -item["bytes"]),
                skipped=[dict(path=p, reason=r) for p, r in skipped.items()])


def _title(item):
    size = item["bytes"] / GB
    amount = f"{size:.3g} GB" if size >= .001 or item["kind"] == "released-trash" else f"{item['bytes']} bytes"
    if item["partial"]:
        amount = "at least " + amount
    if item["kind"] == "released-trash":
        return f"Free {amount}: copies already safe in cold storage, waiting in the Trash"
    path = f"~/{Path(item['path']).relative_to(_root())}"
    what = {"ai-exhaust": "AI session history", "cache": "app caches, rebuilt on demand",
            "duplicate": "duplicate download",
            "refetchable": "can be downloaded again"}.get(item["kind"])
    if _dependency(Path(item["path"]), item["kind"]):
        what = f"reinstallable dependencies, untouched {item['days']} days"
    if what:
        return f"Free {amount}: {path} ({what})"
    days = max(0, item["days"])  # a file dated in the future must not read as "-1203 days"
    return f"Free {amount}: {path} (untouched {days} days)"


def _lungs():
    return Path(os.getenv("LUNGS_HOME") or _root() / "Wildhaven/lungs").expanduser()


def _cold_limit(item):
    scripts = ("lungs.py",) if item["kind"] == "ai-exhaust" else ("cold.py", "lungs.py")
    for script in scripts:
        if not (_lungs() / script).is_file():
            return f"Missing lungs: {_lungs() / script}"
    return None


def suggest():
    with _lock("cards"):
        state = _load("state")
        cards = state.setdefault("cards", {})
        notes = state.setdefault("notes", {})
        for cid in list(cards):
            if not needs.get(cid) and not needs.read_answer(cid):
                del cards[cid]
        slots = 8 - sum(c.get("source") == "tidy" for c in needs.list_open())
        created = []
        for item in scan()["candidates"]:
            if slots <= 0:
                break
            path = item["path"]
            if any(_overlap(Path(path), Path(old["path"])) for old in cards.values()):
                continue
            cold = item["kind"] in ("stale", "only-here-git", "ai-exhaust")
            ctx = WHY[item["kind"]]
            if item["kind"] == "duplicate":
                ctx += item["original"]
            if _dependency(Path(path), item["kind"]):
                ctx = "Move only the dependencies to Trash. Keep the project and reinstall from its manifest."
            if item["partial"]:
                ctx += " Size and activity were sampled."
            if item.get("sensitive"):
                ctx += " This folder contains files named like credentials; the packer refuses real secrets."
            if item["kind"] == "released-trash":
                ctx += "\n" + "\n".join(c["path"] for c in item["children"])
            elif "children" in item:
                ctx += " Only listed caches without open files will move."
            note = notes.get(path) or (cold and _cold_limit(item))
            if note:
                ctx += " " + note
            label = {"cold-store": "Cold-store it", "trash": "Move to Trash",
                     "Cold-store the rest": "Cold-store the rest", "empty": "Empty them"}[item["action"]]
            opts = [{"label": label, "action": item["action"]},
                    {"label": "Keep for now" if item["kind"] == "released-trash" else "Keep", "action": "keep"},
                    {"label": "Ask me in a week", "action": "week"}]
            # Reserve the mapping before publishing a card another client can answer.
            cid = "tidy-" + uuid.uuid4().hex
            cards[cid] = item
            _save("state", state)
            card = needs.create(_title(item), opts, ctx=ctx, source="tidy", id=cid,
                                card_class="delete" if item["action"] == "empty" else "tidy")
            created.append(card)
            slots -= 1
        return created


def _move(path):
    trash = _root() / ".Trash"
    trash.mkdir(mode=0o700, exist_ok=True)
    if trash.resolve() != trash:
        raise ValueError("Unsafe Trash location")
    dest = trash / (path.name[:48] + "-" + uuid.uuid4().hex)
    path.rename(dest)
    return f"Moved to {dest}"


def _empty(item, decisions):
    removed, failures = 0, []
    for child in item["children"]:
        path = Path(child["path"])
        try:
            if _released(path, decisions) != child["identity"]:
                raise _Skip("Trash entry changed")
            shutil.rmtree(path)
            removed += 1
        except ERRORS as exc:
            failures.append(f"{path}: {exc}")
    result = f"Emptied {removed} released folders"
    if failures:
        raise _Skip("; ".join(failures + [result]))
    return result


def _run_lungs(step, args, receipt):
    script = _lungs() / ("cold.py" if step in ("stage", "release") else "lungs.py")
    if not script.is_file():
        raise ValueError(f"Missing lungs: {script}")
    brew = Path("/opt/homebrew/bin/python3.13")
    python = os.getenv("LUNGS_PYTHON") or (str(brew) if brew.is_file() else sys.executable)
    cmd = [python, str(script), step, *args]
    timeout = {"stage": 1800, "land": 7200, "restore": 3600, "release": 1800, "letgo": 1800}[step]
    _log().parent.mkdir(parents=True, exist_ok=True)
    with _log().open("a") as log:
        print(shlex.join(cmd), file=log, flush=True)
        proc = subprocess.run(cmd, timeout=timeout, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=log, env={**os.environ, "HOME": str(_root())})
        output = os.fsdecode(proc.stdout).strip()
        print(output, file=log)
    # cold prints a single line; lungs pretty-prints its final object.
    try:
        data = json.loads(output[output.rfind("\n{") + 1:])
    except json.JSONDecodeError:
        proc.check_returncode()
        raise
    if not isinstance(data, dict):
        raise ValueError("Expected a Lungs receipt")
    receipt["lungs"] = data
    proc.check_returncode()
    outcome = str(data.get("outcome", ""))
    ok = data.get("ok")
    if "ok" not in data:
        if step in ("stage", "release"):
            ok = outcome.startswith("staged " if step == "stage" else "released ")
        elif step == "land":
            verify = data.get("verify")
            ok = isinstance(verify, dict) and verify.get("ok") is True and bool(data.get("landed"))
            if args[-1] != "staged" and outcome == "nothing new has gone quiet":
                ok = True  # letgo can still release previously proven sessions.
        elif step == "letgo":
            ok = data.get("spec") == "lungs-letgo/1" and data.get("dry_run") is False
    if ok is not True or data.get("dry_run") or outcome.startswith("refused"):
        raise ValueError(data.get("error") or outcome or f"{step} failed")
    return data


def _fetched(job):
    base = _home() / "tidy/fetched"
    base.mkdir(mode=0o700, exist_ok=True)
    if base.resolve() != base:
        raise ValueError("Unsafe fetch location")
    if "fetched" not in job and job["step"] == "restore" and not job["restored"]:
        job["fetched"] = tempfile.mkdtemp(dir=base)
    path = Path(job.get("fetched", ""))
    if path.parent != base or path.resolve() != path or not path.is_dir():
        raise ValueError("Missing or unsafe fetched directory")
    return path


def _advance(item, job, receipt, rules):
    step = job["step"]
    path = item["path"]
    ai = item["kind"] == "ai-exhaust"
    tool = job["tool"]
    if step == "stage":
        data = _run_lungs(step, ["folder", "--path", path, "--quiet-days", str(rules["stale_days"])], receipt)
        job["held"] = data.get("held", 0)
        job["step"] = "land" if data.get("staged") != 0 else "done"
    elif step == "land":
        data = _run_lungs(step, ["--tool", tool], receipt)
        if ai:
            job["step"] = "letgo"
        else:
            tags = data.get("tags") or [data.get("tag")]
            if not isinstance(tags, list) or not all(isinstance(t, str) and t.strip() for t in tags):
                raise ValueError("Missing landing tag")
            job.update(step="restore", tags=list(dict.fromkeys(tags)), restored=0)
    elif step == "restore":
        index = job["restored"]
        tag = job["tags"][index]
        dest = _fetched(job)
        if len(job["tags"]) > 1:
            dest /= str(index)
        if dest.exists() and any(dest.iterdir()):
            shutil.rmtree(dest)  # Only an incomplete attempt at this tag.
        dest.mkdir(exist_ok=True)
        data = _run_lungs(step, ["--tag", tag, "--into", str(dest)], receipt)
        if data.get("tag", tag) != tag:
            raise ValueError("Wrong restored tag")
        job["restored"] += 1
        if job["restored"] == len(job["tags"]):
            job["step"] = "release"
    elif step == "release":
        data = _run_lungs(step, ["folder", "--path", path, "--fetched", str(_fetched(job))], receipt)
        job["held"] += data.get("kept_count", len(data.get("kept", [])))
        job["step"] = "cleanup"
    elif step == "letgo":
        data = _run_lungs(step, ["--tool", tool, "--older-than", "0"], receipt)
        job["step"] = "done"
    else:
        raise ValueError("Unknown cold-storage step")
    if not ai:
        receipt["held"] = job["held"]
    return data.get("outcome") or f"{step} succeeded"


def _validate(item, decisions, rules):
    path = Path(item["path"])
    if not path.exists():
        raise _Skip("not found")
    skipped = {}
    targets = _targets(rules, decisions, skipped)
    kind = targets.get(path)
    if kind == "stale":
        _check_path(path, _root(), decisions)
    if item["kind"] == "duplicate" and targets.get(path.parent) == "duplicate":
        kind = "duplicate"
    elif (rules["cache"] and _dependency(path, item["kind"])
          and any(targets.get(p) == "stale" for p in path.parents)):
        _check_path(path, _root(), decisions)
        kind = "cache"
    expected = "stale" if item["kind"] == "only-here-git" else item["kind"]
    if kind != expected:
        raise _Skip(skipped.get(str(path), "rules changed"))
    group = _grouped(path, kind)
    st = path.stat()
    if group != ("children" in item) or [st.st_dev, st.st_ino] != item["identity"]:
        raise _Skip("folder changed")
    return kind, group


def _act(item, decisions):
    rules = _rules()
    kind, group = _validate(item, decisions, rules)
    path = Path(item["path"])
    ready, failures = [], []
    for child in item.get("children", [item]):
        target = Path(child["path"])
        try:
            if group:
                if target.parent != path:
                    raise _Skip("invalid cache child")
                _check_path(target, _root(), decisions, child=True)
            fresh = _candidate(target, kind, rules, set(), {}, approved=child)
            if fresh["action"] != item["action"] or fresh["kind"] != kind:
                raise _Skip("action changed")
            ready.append(fresh)
        except ERRORS as exc:
            failures.append(f"{target}: {exc}")

    results = []
    if ready:
        verified = {}
        if kind == "duplicate":
            for copy in (path, Path(item["original"])):
                st = _download(copy, decisions, set())
                if copy == path and not 0 < st.st_mtime < time.time() - rules["stale_days"] * DAY:
                    raise _Skip("too recent or unknown age")
                if copy == path and [st.st_dev, st.st_ino] != item["identity"]:
                    raise _Skip("download changed")
                if _digest(copy, st, None) != item["digest"]:
                    raise _Skip("download changed")
                verified[copy] = st
            if len(verified) != 2:
                raise _Skip("missing original")
        opened = _open_files()
        for copy, before in verified.items():
            after = _download(copy, decisions, opened)
            if not os.path.samestat(before, after) or before.st_ctime_ns != after.st_ctime_ns:
                raise _Skip("download changed")
        for fresh in ready:
            target = Path(fresh["path"])
            try:
                if kind != "ai-exhaust" and target in opened:
                    raise _Skip("open files")
                st = target.lstat()
                if target.resolve() != target or [st.st_dev, st.st_ino] != fresh["identity"]:
                    raise _Skip("folder changed")
                results.append(_move(target))
            except ERRORS as exc:
                failures.append(f"{target}: {exc}")
    if failures:
        raise _Skip("; ".join(failures + results))
    return "; ".join(results)


def _record(receipts, receipt):
    receipt["utc"] = datetime.now(timezone.utc).isoformat()
    with (_home() / "tidy/receipts.jsonl").open("a") as out:
        out.write(json.dumps(receipt) + "\n")
    receipts.append(receipt)


def _cold_job(item, jobs, decisions, rules):
    path = item["path"]
    kind, _ = _validate(item, decisions, rules)
    ai = kind == "ai-exhaust"
    tool = TOOLS[str(Path(path).relative_to(_root()))] if ai else "staged"
    job = jobs.get(path)
    if job and job["identity"] == item["identity"] and job["tool"] == tool:
        return job
    fresh = _candidate(Path(path), kind, rules, set(), {}, approved=item)
    if fresh["action"] != item["action"] or fresh["kind"] != item["kind"]:
        raise _Skip("action changed")
    job = jobs[path] = dict(identity=item["identity"], step="land" if ai else "stage", tool=tool)
    return job


def settle():
    with _lock("cards"):
        state = _load("state")
        decisions = _load("decisions")
        notes = state.setdefault("notes", {})
        jobs = state.setdefault("jobs", {})
        receipts = []
        # land --tool staged is global. Give each folder its own stage/land pair.
        cards = state.get("cards", {})
        answers = {cid: needs.read_answer(cid) for cid in cards}
        staging = next((c["path"] for cid, c in cards.items() if answers[cid]
                        and (j := jobs.get(c["path"])) and j["tool"] == "staged"
                        and j["step"] in ("stage", "land")), None)
        for cid, answer in answers.items():
            if not answer:
                continue
            item = cards[cid]
            path = item["path"]
            action = answer.get("action")
            base = {"path": path, "bytes": item["bytes"], "action": action}
            receipt = base.copy()
            pending = False
            try:
                card = needs.get(cid)
                choice = answer["choice"]
                if (not card or card.get("source") != "tidy" or len(card["opts"]) != 3
                        or type(choice) is not int or choice not in (1, 2, 3)
                        or action != (item["action"], "keep", "week")[choice - 1]
                        or card["opts"][choice - 1].get("action") != action):
                    raise ValueError("Invalid approval")
                if action in ("keep", "week"):
                    targets = item["children"] if item["kind"] == "released-trash" else [item]
                    for target in targets:
                        decisions[target["path"]] = "keep" if action == "keep" else time.time() + 7 * DAY
                    _save("decisions", decisions)
                    result = "Kept" if action == "keep" else "Snoozed for a week"
                elif action == "empty" and item["kind"] == "released-trash":
                    result = _empty(item, decisions)
                elif action == "trash" and item["kind"] in ("cache", "refetchable", "duplicate"):
                    result = _act(item, decisions)
                elif action in ("cold-store", "Cold-store the rest"):
                    if (staging and staging != path and item["kind"] != "ai-exhaust"
                            and jobs.get(path, {}).get("step", "stage") in ("stage", "land")):
                        continue
                    rules = _rules()
                    job = _cold_job(item, jobs, decisions, rules)
                    if job["tool"] == "staged" and job["step"] in ("stage", "land"):
                        staging = path
                    receipt = dict(base, step=job["step"])
                    if job["step"] != "cleanup":
                        result = _advance(item, job, receipt, rules)
                        job.pop("tries", None)
                    if job["step"] == "letgo":
                        _save("state", state)
                        _record(receipts, dict(receipt, result=result))
                        receipt = dict(base, step=job["step"])
                        result = _advance(item, job, receipt, rules)
                    if job["step"] == "cleanup":
                        _save("state", state)
                        shutil.rmtree(_fetched(job))
                        job["step"] = "done"
                        if receipt["step"] == "cleanup":
                            result = "Removed fetched copies"
                    pending = job["step"] != "done"
                    if not pending:
                        del jobs[path]
                else:
                    raise ValueError("Action changed; new approval required")
                notes.pop(path, None)
            except ERRORS as exc:
                result = "Skipped: " + str(exc)
                notes[path] = "Previous attempt: " + result
                if "step" in receipt:
                    job = jobs[path]
                    job["tries"] = job.get("tries", 0) + 1
                    receipt["attempt"] = job["tries"]
                    pending = job["tries"] < 3
                    if not pending:
                        job.pop("tries")
                    _log().parent.mkdir(parents=True, exist_ok=True)
                    with _log().open("a") as log:
                        print(path, receipt["step"], result, file=log)
            if not pending:
                del state["cards"][cid]
            _save("state", state)
            _record(receipts, dict(receipt, result=result))
        return receipts


def status():
    return dict(_disk(), open=sum(c.get("source") == "tidy" for c in needs.list_open()),
                last_scan=_load("watch").get("last_scan"))


def _log():
    return _home() / "logs/tidy.log"


def watch(free_percent=None):
    _log().parent.mkdir(parents=True, exist_ok=True)
    with _lock("watch"), closing(logging.FileHandler(_log())) as handler:
        handler.setFormatter(logging.Formatter("%(asctime)s %(message)s"))
        LOG.setLevel(logging.INFO)
        LOG.addHandler(handler)
        try:
            while True:
                try:
                    receipts = settle()
                    threshold = _rules()["free_percent"] if free_percent is None else free_percent
                    now = time.time()
                    if (any(r.get("attempt") == 3 for r in receipts) or _disk()["free_percent"] < threshold
                            or now - _load("watch").get("last_scan", 0) >= DAY):
                        LOG.info("Opened %d cards", len(suggest()))
                        _save("watch", {"last_scan": now})
                    LOG.info("Settled %d cards", len(receipts))
                except ERRORS:
                    LOG.exception("Tidy tick failed")
                time.sleep(1800)
        finally:
            LOG.removeHandler(handler)


def install_launchd(dry_run=False):
    label = "com.openrappter.tidy"
    path = _root() / "Library/LaunchAgents" / (label + ".plist")
    env = {key: os.environ[key] for key in ("OPENRAPPTER_HOME", "OPENRAPPTER_NEEDS_DIR",
                                           "TIDY_HOME_ROOT", "LUNGS_HOME", "LUNGS_PYTHON",
                                           "LUNGS_PACKS") if key in os.environ}
    env["PATH"] = f"{Path(sys.executable).parent}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    data = plistlib.dumps(dict(Label=label, RunAtLoad=True, KeepAlive=True,
                               ProgramArguments=[sys.executable, "-m", "openrappter.tidy", "watch"],
                               EnvironmentVariables=env, StandardOutPath=str(_log()),
                               StandardErrorPath=str(_log())))
    if dry_run:
        print(data.decode())
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        _log().parent.mkdir(parents=True, exist_ok=True)
        needs._write(path, data)
    print(f"launchctl bootstrap gui/{os.getuid()} {shlex.quote(str(path))}")


def add_commands(parser):
    sub = parser.add_subparsers(dest="tidy_command", required=True)
    scan_parser = sub.add_parser("scan")
    scan_parser.add_argument("--json", action="store_true")
    scan_parser.add_argument("--all", action="store_true")
    for name in ("suggest", "settle", "status"):
        sub.add_parser(name)
    sub.add_parser("watch").add_argument("--free-percent", type=float)
    sub.add_parser("install-launchd").add_argument("--dry-run", action="store_true")


def run(args):
    cmd = args.tidy_command
    if cmd == "watch":
        return watch(args.free_percent)
    if cmd == "install-launchd":
        return install_launchd(args.dry_run)
    data = {"scan": scan, "suggest": suggest, "settle": settle, "status": status}[cmd]()
    if cmd == "scan" and not args.json:
        print(f"{data['free'] / GB:.1f} GB free ({data['free_percent']:.1f}%)")
        for item in data["candidates"][:15]:
            print(f"{_title(item)}  [{item['action']}]")
        if args.all:
            print("Skipped:")
            for skip in data["skipped"]:
                print(skip["path"], "-", skip["reason"])
        else:
            print(f"Skipped: {len(data['skipped'])} folders (use --all to list)")
    else:
        print(json.dumps(data, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    add_commands(parser)
    run(parser.parse_args())
