"""Stuck check: a saved chat waiting for a file must let go when the person asks something else.
Runs the saved chats on this computer only, no model, no network."""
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
def ask(said, sf, dry=False):
    env = dict(os.environ, STILL_QUIET_MISS="1"); env.pop("STILL_DRY", None)
    if dry: env["STILL_DRY"] = "1"
    out = _run([_py(), "-I", str(HERE / "engine.py"), str(HERE / "saved"), said, str(sf)],
                         capture_output=True, text=True, env=env, cwd=HERE).stdout
    return json.loads(out)
ok = 0; checks = []
with tempfile.TemporaryDirectory() as t:
    sf = Path(t) / "s.json"
    a = ask("find large files", sf)   # no folder named, so it must ask (a named folder is taken: tests/still_folders.rs)
    checks.append(("asks a question and waits", bool(json.loads(sf.read_text()).get("waiting"))))
    checks.append(("says how to step out", "stop" in a["text"].lower()))
    b = ask("what time is it", sf)
    checks.append(("other ask is not taken as the answer", b.get("app") is None and "couldn't find" not in b["text"]))
    checks.append(("other ask clears the wait", not json.loads(sf.read_text()).get("waiting")))
    c = ask("how much space do I have", sf, dry=True)
    checks.append(("next ask routes to Space check", c.get("app") == "Space check"))
for name, good in checks:
    ok += good; print(("pass " if good else "FAIL ") + name)
print(f"stuck {ok}/{len(checks)}")
sys.exit(0 if ok == len(checks) else 1)
