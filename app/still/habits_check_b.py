"""Habits layer checks (no model, no network): python3 -I still/habits_check.py -> 'N/M' and exit 0 only if all pass."""
import json, os, shutil, subprocess, sys, tempfile
import shutil as _sh
def _py():
    # Store Python on Windows reports a package path that cannot be started; use the alias on PATH.
    e = sys.executable
    if os.name == "nt" and "\\WindowsApps\\PythonSoftwareFoundation" in e:
        return _sh.which("python3") or _sh.which("python") or e
    return e
def _run(*a, **k):
    # Windows Store Python sometimes refuses a start under load (error 1920); try again a few times.
    import time
    for n in range(5):
        try:
            p = subprocess.run(*a, **k)
            err = p.stderr if isinstance(p.stderr, str) else (p.stderr or b"").decode("utf-8", "replace")
            if os.name == "nt" and p.returncode == 101 and str(err).startswith("Unable to create process") and n < 4:
                time.sleep(0.3 * (n + 1)); continue
            return p
        except OSError as x:
            if getattr(x, "winerror", None) != 1920 or n == 4: raise
            time.sleep(0.3 * (n + 1))
from pathlib import Path

LAYER = Path(__file__).resolve().parent / "habits" / "layer.py"


def run(moment, data):
    p = _run([_py(), "-I", str(LAYER), moment], input=json.dumps(data), capture_output=True, text=True, timeout=10)
    return p.returncode, (json.loads(p.stdout) if p.returncode == 0 and p.stdout.strip() else p.stderr)


def check_folder(tmp):
    home = str(tmp / "h1")
    bad = ["C:\\Windows", "\\\\server\\share", "~root", "/etc", "../x", "a/../../b", "Downloads\\..\\..", "~/x", "a:b"]
    good = ["Downloads", "Desktop/inbox", "My Files"]
    for at in bad:
        c, out = run("set", {"home": home, "watch": "new_files", "at": at, "say": "x"})
        if c != 0 or out["ok"]: return f"accepted {at!r}"
    for at in good:
        c, out = run("set", {"home": home, "watch": "new_files", "at": at, "say": "x"})
        if c != 0 or not out["ok"]: return f"rejected {at!r}"
    return None


def check_unreadable(tmp):
    if os.name != "posix" or os.geteuid() == 0: return None
    home, user = tmp / "h2", tmp / "u2"
    (user / "Locked").mkdir(parents=True); (user / "Open").mkdir()
    (home / "habits").mkdir(parents=True)
    rules = [{"watch": "new_files", "at": "Locked", "say": "L {n}"}, {"watch": "new_files", "at": "Open", "say": "O {n}"},
             {"watch": "hour", "at": "9", "say": "nine"}]
    (home / "habits" / "habits.json").write_text(json.dumps(rules))
    os.chmod(user / "Locked", 0)
    try:
        c, out = run("tick", {"home": str(home), "user_home": str(user), "hour": 8})
        if c != 0: return "tick crashed on an unreadable folder"
        (user / "Open" / "a.txt").write_text("a")
        c, out = run("tick", {"home": str(home), "user_home": str(user), "hour": 9})
        if c != 0: return "second tick crashed"
        if sorted(out["say"]) != ["O 1", "nine"]: return f"other habits stopped: {out}"
    finally:
        os.chmod(user / "Locked", 0o755)
    return None


def check_seen_keys(tmp):
    home, user = tmp / "h3", tmp / "u3"
    (user / "Open").mkdir(parents=True); (home / "habits").mkdir(parents=True)
    a = {"watch": "new_files", "at": "Open", "say": "files {n}"}; b = {"watch": "hour", "at": "10", "say": "ten"}
    (home / "habits" / "habits.json").write_text(json.dumps([a, b]))
    _, out = run("tick", {"home": str(home), "user_home": str(user), "hour": 10})
    if out["say"] != ["ten"]: return f"first tick: {out}"
    (home / "habits" / "habits.json").write_text(json.dumps([b]))  # habit edit removes the folder habit
    _, out = run("tick", {"home": str(home), "user_home": str(user), "hour": 10})
    if out["say"]: return f"hour habit repeated after edit: {out}"
    # old list-form seen.json reads safely (no crash, no repeat of a matching position)
    (home / "habits" / "seen.json").write_text(json.dumps(["10"]))
    c, out = run("tick", {"home": str(home), "user_home": str(user), "hour": 10})
    if c != 0: return "old list-form seen crashed"
    if out["say"]: return f"old list-form seen repeated: {out}"
    return None


def main():
    tmp = Path(tempfile.mkdtemp(prefix="habits-check-"))
    checks = [("folder", check_folder), ("unreadable", check_unreadable), ("seen_keys", check_seen_keys)]
    passed = 0
    try:
        for name, fn in checks:
            try: err = fn(tmp)
            except Exception as e: err = f"{type(e).__name__}: {e}"
            print(f"{'PASS' if err is None else 'FAIL'} {name}{'' if err is None else ': ' + err}")
            passed += err is None
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"{passed}/{len(checks)}")
    sys.exit(0 if passed == len(checks) else 1)


if __name__ == "__main__":
    main()
