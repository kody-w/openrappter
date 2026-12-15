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
    "refetchable": [".ollama/models", ".rapp/mirror*"],
    "stale": ["*"],
    "stale_days": 14, "stale_gb": 1, "budget_seconds": 3, "free_percent": 20,
}
WHY = {
    "cache": "Rebuildable cache. Move it to Trash; applications can regenerate it.",
    "refetchable": "Local models or mirrors. Move to Trash; they can be downloaded again.",
    "ai-exhaust": "AI session history. Lungs shelves sessions and releases only verified old copies.",
    "stale": "Inactive folder, possibly unique. Cold storage requires a verified shelf copy.",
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


def _allowed(path, root, held):
    rel = path.relative_to(root)
    if not rel.parts or ".." in rel.parts or _sensitive(str(rel)):
        return False
    top = rel.parts[0].casefold()
    if top in {"documents", "desktop", "pictures", "movies", "music", ".ssh",
               ".gnupg", ".config", ".openrappter", ".trash"}:
        return False
    if top == "library" and rel.parts[:2] != ("Library", "Caches"):
        return False
    return (not any(_overlap(path, other) for other in held)
            and not path.is_symlink() and path.is_dir() and not path.is_mount())


def _targets(rules, decisions):
    root = _root()
    held = [_home(), Path(os.getenv("OPENRAPPTER_NEEDS_DIR") or _home() / "needs").expanduser().resolve()]
    held.extend(Path(path) for path, until in decisions.items()
                if until == "keep" or until > time.time())
    targets = {}
    for kind in WHY:
        for pattern in rules[kind]:
            rel = Path(pattern.removeprefix("~/"))
            if rel.is_absolute() or ".." in rel.parts or not rel.name or rel.name == "**":
                raise ValueError(f"Invalid Tidy path: {pattern}")
            parent = root / rel.parent
            if not parent.is_dir() or parent.resolve() != parent:
                continue
            for path in parent.glob(rel.name):
                if not _allowed(path, root, held):
                    continue
                if kind == "ai-exhaust" and str(path.relative_to(root)) not in TOOLS:
                    raise ValueError(f"No lungs tool for {path}")
                targets[path] = kind
                held.append(path)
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


def _git_safe(path):
    for args in (("status", "--porcelain", "--untracked-files=all"),
                 ("rev-list", "@{u}..HEAD")):
        proc = subprocess.run(["git", "--no-optional-locks", "-C", str(path), *args],
                              timeout=10, capture_output=True)
        if proc.returncode or proc.stdout:
            return False
    return True


def _measure(path, budget, cached, check_age):
    """Bound size/mtime sampling; never infer safety from a partial sample."""
    st = path.stat()
    identity = [st.st_dev, st.st_ino]
    now = time.time()
    reuse = cached.get("identity") == identity and 0 <= now - cached["at"] < DAY / 4
    size = cached["bytes"] if reuse else 0
    partial = cached["partial"] if reuse else False
    newest = max(st.st_mtime, cached["newest"]) if reuse else st.st_mtime
    deadline = time.monotonic() + budget
    pending = [path]
    while pending:
        folder = pending.pop()
        with os.scandir(folder) as entries:
            for entry in entries:
                if _sensitive(entry.name):
                    return None
                if entry.name == ".git" and not _git_safe(folder):
                    return None
                directory = entry.is_dir(follow_symlinks=False)
                if directory:
                    if entry.stat(follow_symlinks=False).st_dev != st.st_dev:
                        return None
                    pending.append(Path(entry.path))
                if time.monotonic() >= deadline:
                    partial = partial or not reuse
                    # Finish checking names and repositories, or fail closed.
                    if time.monotonic() > deadline + 5:
                        return None
                    continue
                if reuse and not check_age:
                    continue
                info = entry.stat(follow_symlinks=False)
                newest = max(newest, info.st_mtime)
                if not reuse and entry.is_file(follow_symlinks=False):
                    size += info.st_size
    return {"identity": identity, "at": cached["at"] if reuse else now,
            "bytes": size, "partial": partial, "newest": newest}


def _candidate(path, kind, rules, opened, sizes):
    if path in opened:
        return None
    for parent in path.parents:
        if (parent / ".git").exists() and not _git_safe(parent):
            return None
        if parent == _root():
            break
    key = str(path)
    info = _measure(path, rules["budget_seconds"], sizes.get(key, {}), kind == "stale")
    if not info or not info["bytes"]:
        return None
    sizes[key] = info
    age = (time.time() - info["newest"]) / DAY
    if kind == "stale" and (age <= rules["stale_days"] or info["bytes"] <= rules["stale_gb"] * GB):
        return None
    action = "trash" if kind in ("cache", "refetchable") else "cold-store"
    return dict(info, path=key, kind=kind, action=action, days=int(age))


def _disk():
    usage = shutil.disk_usage("/")
    return {"free": usage.free, "total": usage.total, "free_percent": 100 * usage.free / usage.total}


def scan():
    rules = _rules()
    sizes = _load("sizes")
    opened = _open_files()
    found = []
    for path, kind in _targets(rules, _load("decisions")).items():
        try:
            item = _candidate(path, kind, rules, opened, sizes)
        except (OSError, subprocess.SubprocessError) as exc:
            LOG.warning("Skipping %s: %s", path, exc)
            continue
        if item:
            found.append(item)
    _save("sizes", sizes)
    return dict(_disk(), candidates=sorted(found, key=lambda item: -item["bytes"]))


def _title(item):
    size = item["bytes"] / GB
    amount = f"{size:.3g} GB" if size >= .001 else f"{item['bytes']} bytes"
    if item["partial"]:
        amount = "at least " + amount
    age = f" (untouched {item['days']} days)" if item["kind"] == "stale" else ""
    return f"Free {amount}: ~/{Path(item['path']).relative_to(_root())}{age}"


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
            note = notes.get(path) or (cold and _cold_limit(item))
            if note:
                ctx += " " + note
            opts = [{"label": "Cold-store it" if cold else "Move to Trash", "action": item["action"]},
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


def settle():
    with _lock("cards"):
        state = _load("state")
        decisions = _load("decisions")
        notes = state.setdefault("notes", {})
        receipts = []
        opened = None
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
                else:
                    rules = _rules()
                    target = Path(path)
                    if opened is None:
                        opened = _open_files()
                    kind = _targets(rules, decisions).get(target)
                    fresh = kind and _candidate(target, kind, rules, opened, {})
                    if (not fresh or kind != item["kind"] or fresh["identity"] != item["identity"]
                            or fresh["action"] != action):
                        raise ValueError("Skipped: folder changed or no longer safe")
                    result = _move(fresh)
                    if action == "cold-store":
                        opened = None  # Lungs can run for many minutes.
                notes.pop(path, None)
            except ERRORS as exc:
                result = str(exc)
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
                                           "TIDY_HOME_ROOT", "LUNGS_HOME") if key in os.environ}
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
    sub.add_parser("scan").add_argument("--json", action="store_true")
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
        for item in data["candidates"]:
            print(_title(item), "-", item["action"])
    else:
        print(json.dumps(data, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    add_commands(parser)
    run(parser.parse_args())
