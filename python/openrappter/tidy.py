"""Find disk exhaust and request approval. Only settle() can move anything.

tidy/rules.json overrides individual DEFAULTS keys. Paths are home-relative;
only the final component may be a glob. Use [] to disable a kind.
"""

from __future__ import annotations

import argparse
from contextlib import closing, contextmanager
from datetime import datetime, timezone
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
import time
import uuid

from openrappter import needs


DAY = 86400
GB = 1_000_000_000
LSOF = "/usr/sbin/lsof"
TOOLS = {".copilot/session-state": "copilot-cli", ".claude/projects": "claude-code",
         ".codex/sessions": "codex"}
DEFAULTS = {
    "ai-exhaust": list(TOOLS),
    "cache": ["Library/Caches", ".cache", ".npm/_cacache"],
    "refetchable": [".ollama/models", ".rapp/mirror*", ".rapp/hub"],
    "stale": ["*"],
    "stale_days": 7, "stale_gb": 1, "budget_seconds": 20, "free_percent": 20,
}
WHY = {
    "cache": "Rebuildable cache. Move it to Trash; applications can regenerate it.",
    "refetchable": "Local models or mirrors. Move to Trash; they can be downloaded again.",
    "ai-exhaust": "AI session history. Lungs shelves sessions and releases only verified old copies.",
    "stale": "Inactive folder, possibly unique. Cold storage requires a verified shelf copy.",
    "only-here-git": ("This folder has git work that exists only here; cold storage would back it up "
                      "encrypted; nothing is deleted until it's verified on the shelf."),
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
    return any(word in name.casefold() for word in ("credential", "secret", "token", "keychain"))


class _Skip(ValueError):
    pass


def _grouped(path, kind):
    return kind == "cache" and str(path.relative_to(_root())) in (".cache", "Library/Caches")


def _check_path(path, root, decisions, *, child=False, group=False):
    rel = path.relative_to(root)
    if not rel.parts or ".." in rel.parts or _sensitive(str(rel)):
        raise _Skip("sensitive name")
    for other, until in decisions.items():
        if _overlap(path, Path(other)) and not (group and path in Path(other).parents):
            if until == "keep":
                raise _Skip("kept")
            if until > time.time():
                raise _Skip("snoozed")
    top = rel.parts[0].casefold()
    if top in {"documents", "desktop", "pictures", "movies", "music", ".ssh",
               ".gnupg", ".config", ".openrappter", ".trash"}:
        raise _Skip("personal folder")
    if top == "library" and rel.parts[:2] != ("Library", "Caches"):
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
    for kind in ("ai-exhaust", "cache", "refetchable", "stale"):
        for pattern in sorted(rules[kind], key=lambda p: len(Path(p.removeprefix("~/")).parts)):
            rel = Path(pattern.removeprefix("~/"))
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
                    _check_path(path, root, decisions, group=_grouped(path, kind))
                    if _overlap(path, needs_dir):
                        skipped[str(path)] = "personal folder"
                        continue
                    if any(_overlap(path, other) for other in targets):
                        continue
                except _Skip as exc:
                    skipped[str(path)] = str(exc)
                    continue
                if kind == "ai-exhaust" and str(path.relative_to(root)) not in TOOLS:
                    raise ValueError(f"No lungs tool for {path}")
                targets[path] = kind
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


def _measure(path, budget, cached):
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
    base = st.st_mtime if stat.S_ISREG(st.st_mode) else 0
    newest = max(base, cached["newest"]) if reuse else base
    deadline = time.monotonic() + budget if budget is not None else None
    pending = [path] if stat.S_ISDIR(st.st_mode) else []
    while pending:
        folder = pending.pop()
        with os.scandir(folder) as entries:
            for entry in entries:
                sensitive |= _sensitive(entry.name)
                if entry.name == ".git" and str(folder) not in git:
                    git[str(folder)] = _git_state(folder)
                directory = entry.is_dir(follow_symlinks=False)
                if directory:
                    if entry.stat(follow_symlinks=False).st_dev != st.st_dev:
                        raise _Skip("personal folder")
                    pending.append(Path(entry.path))
                info = entry.stat(follow_symlinks=False)
                regular = entry.is_file(follow_symlinks=False)
                if regular and ".git" not in Path(entry.path).relative_to(path).parts:
                    newest = max(newest, info.st_mtime)
                if not reuse and regular:
                    size += info.st_size
                if deadline is not None and time.monotonic() >= deadline:
                    partial = True
                    pending.clear()
                    break
    return {"identity": identity, "at": cached["at"] if reuse else now,
            "bytes": size, "partial": partial, "newest": newest,
            "sensitive": sensitive, "git": git}


def _candidate(path, kind, rules, opened, sizes, *, approved=None):
    if kind != "ai-exhaust" and path in opened:
        raise _Skip("open files")
    key = str(path)
    budget = rules["budget_seconds"] if approved is None else None
    info = _measure(path, budget, sizes.get(key, {}))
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
    age = (time.time() - info["newest"]) / DAY
    action = "trash" if kind in ("cache", "refetchable") else "cold-store"
    if action == "trash" and info["sensitive"]:
        raise _Skip("sensitive name")
    if not info["bytes"] or (kind == "stale" and info["bytes"] <= rules["stale_gb"] * GB):
        raise _Skip("too small")
    if kind == "stale":
        local_git = None in info["git"].values()
        # A sampled scan is good enough to SUGGEST; settle() re-checks the whole tree before acting.
        if age <= rules["stale_days"]:
            raise _Skip("active git work" if local_git else "too recent")
        if local_git:
            kind, action = "only-here-git", "back up first"
    return dict(info, path=key, kind=kind, action=action, days=int(age))


def _disk():
    usage = shutil.disk_usage("/")
    return {"free": usage.free, "total": usage.total, "free_percent": 100 * usage.free / usage.total}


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
            children = list(path.iterdir()) if group else [path]
            st = path.stat()
        except OSError as exc:
            LOG.warning("Skipping %s: %s", path, exc)
            skipped[str(path)] = "not found"
            continue
        caches = []
        if not children:
            skipped[str(path)] = "too small"
        for child in children:
            try:
                if group:
                    _check_path(child, _root(), decisions, child=True)
                item = _candidate(child, kind, rules, set() if group else opened, sizes)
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
        if caches:
            found.append(dict(path=str(path), identity=[st.st_dev, st.st_ino], kind=kind, action="trash",
                              children=caches, days=min(c["days"] for c in caches),
                              bytes=sum(c["bytes"] for c in caches),
                              partial=any(c["partial"] for c in caches)))
    _save("sizes", sizes)
    return dict(_disk(), candidates=sorted(found, key=lambda item: -item["bytes"]),
                skipped=[dict(path=p, reason=r) for p, r in skipped.items()])


def _title(item):
    size = item["bytes"] / GB
    amount = f"{size:.3g} GB" if size >= .001 else f"{item['bytes']} bytes"
    if item["partial"]:
        amount = "at least " + amount
    path = f"~/{Path(item['path']).relative_to(_root())}"
    what = {"ai-exhaust": "AI session history", "cache": "app caches, rebuilt on demand",
            "refetchable": "can be downloaded again"}.get(item["kind"])
    if what:
        return f"Free {amount}: {path} ({what})"
    days = max(0, item["days"])  # a file dated in the future must not read as "-1203 days"
    return f"Free {amount}: {path} (untouched {days} days)"


def _lungs():
    return Path(os.getenv("LUNGS_HOME") or _root() / "Wildhaven/lungs").expanduser()


def _cold_limit(item):
    script = "cold.py" if item["kind"] == "stale" else "lungs.py"
    if not (_lungs() / script).is_file():
        return f"Missing lungs: {_lungs() / script}"
    if item["kind"] == "stale":
        return "Blocked: cold.py only supports Hatch climb-runs and rounds, not arbitrary folders."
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
            cold = item["action"] == "cold-store"
            ctx = WHY[item["kind"]]
            if item["partial"]:
                ctx += " Size and activity were sampled."
            if item.get("sensitive"):
                ctx += " This folder contains files named like credentials; the packer refuses real secrets."
            if "children" in item:
                ctx += " Only listed caches without open files will move."
            note = notes.get(path) or (cold and _cold_limit(item))
            if note:
                ctx += " " + note
            label = {"cold-store": "Cold-store it", "trash": "Move to Trash",
                     "back up first": "Back up first"}[item["action"]]
            opts = [{"label": label, "action": item["action"]},
                    {"label": "Keep", "action": "keep"},
                    {"label": "Ask me in a week", "action": "week"}]
            # Reserve the mapping before publishing a card another client can answer.
            cid = "tidy-" + uuid.uuid4().hex
            cards[cid] = item
            _save("state", state)
            card = needs.create(_title(item), opts, ctx=ctx, source="tidy", id=cid)
            created.append(card)
            slots -= 1
        return created


def _move(item):
    path = Path(item["path"])
    if item["action"] == "trash":
        trash = _root() / ".Trash"
        trash.mkdir(mode=0o700, exist_ok=True)
        if trash.resolve() != trash:
            raise ValueError("Unsafe Trash location")
        dest = trash / (path.name[:48] + "-" + uuid.uuid4().hex)
        path.rename(dest)
        return f"Moved to {dest}"
    limit = _cold_limit(item)
    if limit:
        raise ValueError(limit)
    tool = TOOLS[str(path.relative_to(_root()))]
    for command in ("land", "letgo"):
        subprocess.run(["python3", str(_lungs() / "lungs.py"), command, "--tool", tool],
                       check=True, timeout=1800, stdout=subprocess.DEVNULL,
                       env={**os.environ, "HOME": str(_root())})
    return f"Ran lungs land and letgo for {tool}"


def _act(item, decisions):
    rules = _rules()
    path = Path(item["path"])
    if not path.exists():
        raise _Skip("not found")
    skipped = {}
    kind = _targets(rules, decisions, skipped).get(path)
    if kind != item["kind"]:
        raise _Skip(skipped.get(str(path), "rules changed"))
    group = _grouped(path, kind)
    st = path.stat()
    if group != ("children" in item) or [st.st_dev, st.st_ino] != item["identity"]:
        raise _Skip("folder changed")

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
        opened = _open_files()
        for fresh in ready:
            target = Path(fresh["path"])
            try:
                if kind != "ai-exhaust" and target in opened:
                    raise _Skip("open files")
                st = target.lstat()
                if target.resolve() != target or [st.st_dev, st.st_ino] != fresh["identity"]:
                    raise _Skip("folder changed")
                results.append(_move(fresh))
            except ERRORS as exc:
                failures.append(f"{target}: {exc}")
    if failures:
        raise _Skip("; ".join(failures + results))
    return "; ".join(results)


def settle():
    with _lock("cards"):
        state = _load("state")
        decisions = _load("decisions")
        notes = state.setdefault("notes", {})
        receipts = []
        for cid, item in list(state.get("cards", {}).items()):
            answer = needs.read_answer(cid)
            if not answer:
                continue
            path = item["path"]
            action = answer.get("action")
            try:
                card = needs.get(cid)
                choice = answer["choice"]
                if (not card or card.get("source") != "tidy" or len(card["opts"]) != 3
                        or type(choice) is not int or choice not in (1, 2, 3)
                        or action != (item["action"], "keep", "week")[choice - 1]
                        or card["opts"][choice - 1].get("action") != action):
                    raise ValueError("Invalid approval")
                if action in ("keep", "week"):
                    decisions[path] = "keep" if action == "keep" else time.time() + 7 * DAY
                    _save("decisions", decisions)
                    result = "Kept" if action == "keep" else "Snoozed for a week"
                elif action == "back up first":
                    result = "needs fleet-vault backup"
                else:
                    result = _act(item, decisions)
                notes.pop(path, None)
            except ERRORS as exc:
                result = "Skipped: " + str(exc)
                notes[path] = "Previous attempt: " + result
            receipt = {"path": path, "bytes": item["bytes"], "action": action,
                       "result": result, "utc": datetime.now(timezone.utc).isoformat()}
            with (_home() / "tidy/receipts.jsonl").open("a") as out:
                out.write(json.dumps(receipt) + "\n")
            receipts.append(receipt)
            del state["cards"][cid]
            _save("state", state)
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
                    if _disk()["free_percent"] < threshold or now - _load("watch").get("last_scan", 0) >= DAY:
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
                                           "TIDY_HOME_ROOT", "LUNGS_HOME", "LUNGS_PACKS") if key in os.environ}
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
