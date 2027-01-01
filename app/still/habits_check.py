"""Checks for still/habits/layer.py: folder rule, unreadable folder, seen keyed by habit. Prints N/M; exit 1 on any miss."""
import json, os, subprocess, sys, tempfile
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
L = str(Path(__file__).resolve().parent / "habits" / "layer.py")
def run(m, d):
    p = _run([_py(), "-I", L, m], input=json.dumps(d), capture_output=True, text=True)
    return p.returncode, (json.loads(p.stdout) if p.returncode == 0 and p.stdout.strip() else p.stderr)
res = []
def check(name, ok): res.append(ok); print(("ok  " if ok else "MISS") + " " + name)
t = Path(tempfile.mkdtemp())
# (a) folder rule
for bad in ["C:\\Windows", "\\\\server\\share", "~root", "/etc", "a/../..", "C:stuff"]:
    h = t / f"a{len(res)}"; _, o = run("set", {"home": str(h), "watch": "new_files", "at": bad, "say": "x"})
    check(f"a: rejects {bad!r}", isinstance(o, dict) and not o["ok"])
h = t / "aok"; _, o = run("set", {"home": str(h), "watch": "new_files", "at": "Documents/Inbox", "say": "x"})
check("a: accepts Documents/Inbox", isinstance(o, dict) and o["ok"])
# (b) unreadable folder
h, u = t / "bh", t / "bu"; (u / "Locked").mkdir(parents=True); (u / "Open").mkdir()
(h / "habits").mkdir(parents=True)
(h / "habits" / "habits.json").write_text(json.dumps([
    {"watch": "new_files", "at": "Locked", "say": "L {n}"}, {"watch": "new_files", "at": "Open", "say": "O {n}"}]))
os.chmod(u / "Locked", 0)
run("tick", {"home": str(h), "user_home": str(u), "hour": 9})
(u / "Open" / "f1").write_text("x")
rc, o = run("tick", {"home": str(h), "user_home": str(u), "hour": 9})
os.chmod(u / "Locked", 0o755)
check("b: unreadable folder skipped, other habit fires", rc == 0 and isinstance(o, dict) and o["say"] == ["O 1"])
# (c) seen keyed by habit
h = t / "ch"; (h / "habits").mkdir(parents=True)
hab = lambda rs: (h / "habits" / "habits.json").write_text(json.dumps(rs))
A = {"watch": "idle_minutes", "at": "50", "say": "stretch"}; B = {"watch": "hour", "at": "9", "say": "morning"}
hab([A, B]); run("tick", {"home": str(h), "user_home": str(t), "hour": 9, "idle_minutes": 0})
hab([B])  # A removed: B moves to position 0
_, o = run("tick", {"home": str(h), "user_home": str(t), "hour": 9, "idle_minutes": 0})
check("c: after an edit the hour habit does not repeat", isinstance(o, dict) and o["say"] == [])
# old list-form seen is read safely
h = t / "co"; (h / "habits").mkdir(parents=True); hab2 = h / "habits"
(hab2 / "habits.json").write_text(json.dumps([B])); (hab2 / "seen.json").write_text(json.dumps(["9"]))
rc, o = run("tick", {"home": str(h), "user_home": str(t), "hour": 9})
check("c: old list seen read safely (no repeat)", rc == 0 and isinstance(o, dict) and o["say"] == [])
# (d) what the person reads
def reply(home, text): return run("after_reply", {"home": str(home), "reply": text})[1]["reply"]
h = t / "d"
for r, words in [({"watch": "new_files", "at": "Desktop", "say": "{n} new files on the desk."}, "New habit: I tell you when new files land in Desktop."),
                 ({"watch": "hour", "at": "9am", "say": "Water the plants"}, 'New habit: at 9:00 I say "Water the plants".'),
                 ({"watch": "idle_minutes", "at": "30", "say": "Stretch?"}, 'New habit: after 30 minutes without a break I say "Stretch?".')]:
    line = "REFLEX " + json.dumps(r)
    check(f"d: {r['watch']} is told in plain words", reply(h, "Done.\n" + line) == "Done.\n\n" + words)
    check(f"d: {r['watch']} said again is no news", reply(h, "Done.\n" + line) == "Done.")
check("d: one that was there from the start is no news", reply(t / "d2", 'Hi.\nREFLEX {"watch": "new_files", "at": "Downloads", "say": "{n} new files landed in Downloads."}') == "Hi.")
check("d: an answer is never left empty", "there already" in reply(h, line))
_, o = run("set", {"home": str(h), **r}); check("d: set again is fine", o["ok"] and len(o["habits"]) == 5)
print(f"{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
