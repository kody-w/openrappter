"""Fixed routing check: everyday asks -> the saved chat that should answer with no model, or None.
Score: +1 right, 0 silent when one should answer, -1 wrong pick. Runs nothing (dry), no network."""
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
HERE = Path(__file__).resolve().parent
S, B = "Space check", "Big files"
CASES = [
 ("How much space do I have left?", S), ("is my disk full", S), ("how much free storage is on my mac", S),
 ("am I running out of room", S), ("how full is my hard drive", S), ("check my disk space", S),
 ("how many gigabytes are free", S), ("do I have enough storage", S), ("what's using up my storage", B),
 ("what are the biggest files on my computer", B), ("find large files in Downloads", B),
 ("what's taking up space in my downloads", B), ("show me huge files I can delete", B),
 ("which files are hogging space", B), ("find old files I could clear out", B), ("clean up my downloads folder", B),
 ("tidy my desktop folder", B), ("what's eating my disk", B),
 ("what's the date today", None), ("how much battery do I have", None), ("what apps are open", None),
 ("find my resume file", None), ("what time is it", None), ("tell me a joke", None), ("what's the weather", None),
 ("send an email to mom", None), ("play some music", None), ("open safari", None), ("what's my wifi network", None),
 ("is my battery healthy", None), ("remind me to call the dentist", None), ("how much memory is free", None),
]
def route(ask):
    with tempfile.TemporaryDirectory() as t:
        env = dict(os.environ, STILL_QUIET_MISS="1", STILL_DRY="1")
        out = _run([_py(), "-I", str(HERE / "engine.py"), str(HERE / "saved"), ask, str(Path(t) / "s.json")],
                             capture_output=True, text=True, env=env, cwd=HERE).stdout
        return json.loads(out).get("app")
score = 0
for ask, want in CASES:
    got = route(ask); pt = 1 if got == want else (0 if got is None else -1); score += pt
    if pt < 1: print(f"{pt:+d} {ask!r}: want {want}, got {got}")
print(f"score {score} of {len(CASES)}")
sys.exit(0)
