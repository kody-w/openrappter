"""Layer 6: rewind.

The open core keeps one hash list per harness in ~/.openrappter/record/harness/<tool>.json (written by
`openrappter --find --harness`). The keeper adds what Git adds to a hash list: an object store of the file contents
(~/.openrappter/keeper/store/<sha256>) and a reflog (~/.openrappter/keeper/reflog.jsonl) of which set was live when.
`rewind <tool> <date>` puts back the last set seen on or before that day, after snapshotting the current set, so the
rewind itself has an exact Undo.
"""
import datetime as dt, hashlib, json, os, pwd, shutil, subprocess
from pathlib import Path

def home():
    return Path(os.environ.get("HOME", "."))

def kdir(): return home() / ".openrappter" / "keeper"
def store(): return kdir() / "store"
def reflog(): return kdir() / "reflog.jsonl"

def guard():
    """Writes happen only in a fake HOME unless KEEPER_REAL=1. The real ~/.claude, ~/.codex, ~/.copilot stay put."""
    real = Path(pwd.getpwuid(os.getuid()).pw_dir).resolve()
    if home().resolve() == real and os.environ.get("KEEPER_REAL") != "1":
        raise SystemExit("Rewind writes only in a test HOME. Set KEEPER_REAL=1 to touch the real one.")

SKIP = {".git", "node_modules", "__pycache__", ".DS_Store"}

def fnv_more(h, b):
    for x in b: h = ((h ^ x) * 0x100000001b3) & 0xFFFFFFFFFFFFFFFF
    return h

def fnv(b): return fnv_more(0xcbf29ce484222325, b)

def core_hash(c):
    """The core's hash of a captured file or folder, recomputed from our copies (same walk as its Find)."""
    h = fnv(b"")
    items = [("", c["blob"])] if "blob" in c else [("/" + r, s) for r, s in sorted(c["tree"].items(), key=lambda x: x[0].split("/"))]
    for rel, s in items:
        h = fnv_more(h, rel.encode()); h = fnv_more(h, fnv(get(s)).to_bytes(8, "little"))
    return f"{h:016x}"

def put(b):
    s = hashlib.sha256(b).hexdigest()
    p = store() / s
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(b)
    return s

def get(s): return (store() / s).read_bytes()

def core(): return os.environ.get("KEEPER_CORE", "openrappter")

def core_snapshot(slug):
    """Ask the core to look (it writes its hash list), then read that list. Never imports core code."""
    subprocess.run([core(), "--find", "--harness", "--json"], env={**os.environ, "HOME": str(home())},
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
    f = home() / ".openrappter" / "record" / "harness" / f"{slug}.json"
    return json.loads(f.read_text()) if f.exists() else {"tool": slug, "items": {}}

def capture(path):
    p = Path(path)
    if p.is_file(): return {"blob": put(p.read_bytes())}
    if p.is_dir():
        return {"tree": {str(f.relative_to(p)): put(f.read_bytes()) for f in sorted(p.rglob("*"))
                         if f.is_file() and not SKIP & set(f.relative_to(p).parts)}}
    return None

def snap(slug, kind="snap", now=None):
    """Keep the contents behind each file in the core's hash list. Returns the snapshot's sha."""
    cs = core_snapshot(slug)
    files, mismatch = {}, 0
    for key, (h, _bytes) in sorted(cs.get("items", {}).items()):
        part, k, rest = key.split("/", 2)
        if k != "file": continue  # hooks and MCP entries live inside files that are captured on their own
        c = capture(rest)
        if c is None: continue
        if core_hash(c) != h: mismatch += 1
        files[rest] = c
    obj = json.dumps({"tool": slug, "items": cs.get("items", {}), "files": files}, sort_keys=True).encode()
    sha = put(obj)
    t = now or dt.datetime.now().astimezone()
    kdir().mkdir(parents=True, exist_ok=True)
    with reflog().open("a") as f:
        f.write(json.dumps({"time": t.isoformat(timespec="seconds"), "day": t.date().isoformat(), "tool": slug,
                            "kind": kind, "snap": sha, "mismatch": mismatch}) + "\n")
    return sha

def log():
    return [json.loads(l) for l in reflog().read_text().splitlines() if l.strip()] if reflog().exists() else []

def load(sha): return json.loads(get(sha))

def pick(slug, day):
    hits = [e for e in log() if e["tool"] == slug and e["kind"] == "snap" and e["day"] <= day]
    return hits[-1]["snap"] if hits else None

def under_home(p):
    try: Path(p).resolve().relative_to(home().resolve()); return True
    except ValueError: return False

def apply(target, current):
    """Make the files match `target` exactly: write each one, remove ones only `current` has."""
    for path, c in target["files"].items():
        if not under_home(path): continue
        p = Path(path)
        if "blob" in c:
            if p.is_dir(): shutil.rmtree(p)
            p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(get(c["blob"]))
        else:
            if p.is_file(): p.unlink()
            if p.is_dir():
                for f in sorted(p.rglob("*"), reverse=True):
                    rel = str(f.relative_to(p))
                    if f.is_file() and rel not in c["tree"]: f.unlink()
            for rel, s in c["tree"].items():
                q = p / rel; q.parent.mkdir(parents=True, exist_ok=True); q.write_bytes(get(s))
    for path in current["files"]:
        if path not in target["files"] and under_home(path):
            p = Path(path)
            if p.is_dir(): shutil.rmtree(p)
            elif p.exists(): p.unlink()

def rewind(slug, day):
    guard()
    target = pick(slug, day)
    if not target: raise SystemExit(f"No {slug} set kept on or before {day}.")
    before = snap(slug, kind="before-rewind")  # the Undo, written first
    apply(load(target), load(before))
    with reflog().open("a") as f:
        f.write(json.dumps({"time": dt.datetime.now().astimezone().isoformat(timespec="seconds"), "tool": slug,
                            "kind": "rewind", "to": target, "day": day, "undo": before}) + "\n")
    return {"to": target, "undo": before}

def undo_last(slug):
    guard()
    r = [e for e in log() if e["tool"] == slug and e["kind"] == "rewind"]
    if not r: raise SystemExit(f"No rewind of {slug} to undo.")
    last = r[-1]
    now = snap(slug, kind="before-undo")
    apply(load(last["undo"]), load(now))
    with reflog().open("a") as f:
        f.write(json.dumps({"time": dt.datetime.now().astimezone().isoformat(timespec="seconds"), "tool": slug,
                            "kind": "undo-rewind", "back_to": last["undo"]}) + "\n")
    return last["undo"]
