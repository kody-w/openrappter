"""sandbox_agent.py: run Python in a locked-down child process and return what it printed.

Lets a helper compute instead of guess. Inputs come in as small {filename: text} files in a fresh scratch folder.

Sandbox (macOS sandbox-exec + resource limits):
  * no network, no running any program but the Python interpreter itself, no child processes
  * reads denied everywhere except the scratch folder, the Python runtime and the system libraries it loads
    (your home folder, /tmp, /etc and other folders are unreadable; only file names and sizes stay visible)
  * writes only inside the scratch folder, which is deleted after the call
  * 15 s CPU, 64 MB per file, 64 open files, 25 s wall clock, a scrubbed environment and a fixed hash seed (so the
    same code gives the same output); a memory cap is asked for too, where the OS enforces it
  * symlinks in a copied folder stay symlinks, so they cannot pull outside files in
Where sandbox-exec is missing (not macOS), available() is False and callers decide what to do.
Standard library only; Python 3.9 compatible.
"""
import json
import os
import shutil
import subprocess
import sys
import uuid

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/sandbox_agent",
    "version": "1.0.0",
    "display_name": "Sandbox",
    "description": "Runs Python with no network, no access to your files and a time limit; returns what it printed.",
    "author": "OpenRappter",
    "category": "data",
    "tags": ["data", "compute", "verify", "sandbox"],
    "requires_env": [],
    "example_call": "Sum the amount column of this CSV.",
}

SANDBOX_EXEC = "/usr/bin/sandbox-exec"
CPU_S, WALL_S, MEM_B, FSIZE_B, OUT_MAX = 15, 25, 1 << 30, 64 << 20, 12000
PY = os.path.realpath(getattr(sys, "_base_executable", None) or sys.executable)
PY_PREFIX = os.path.realpath(sys.base_prefix)

PRELUDE = r'''
import resource, sys
for r, v in ((resource.RLIMIT_CPU, %d), (resource.RLIMIT_FSIZE, %d), (resource.RLIMIT_NOFILE, 64)):
    try: resource.setrlimit(r, (v, v))
    except Exception: pass
try: resource.setrlimit(resource.RLIMIT_AS, (%d, %d))
except Exception: pass
try: resource.setrlimit(resource.RLIMIT_NPROC, (0, 0))
except Exception: pass
sys.argv = ["sandbox"]
sys.path.insert(0, ".")
__src = sys.stdin.read()
exec(compile(__src, "sandbox", "exec"), {"__name__": "__main__"})
''' % (CPU_S, FSIZE_B, MEM_B, MEM_B)

# Read-only system roots the interpreter needs (dyld cache, libSystem, locale, time zones, /dev/null|urandom),
# plus the literal "/" directory dyld lists at launch.
RUNTIME_READ = ("/System", "/usr/lib", "/usr/share", "/Library/Apple/System", "/private/var/db/timezone",
                "/private/var/db/dyld", "/dev")


def available():
    return sys.platform == "darwin" and os.path.exists(SANDBOX_EXEC)


def _profile(scratch):
    s = json.dumps(scratch)
    reads = " ".join(f"(subpath {json.dumps(p)})" for p in (scratch, PY_PREFIX) + RUNTIME_READ)
    return f"""(version 1)
(allow default)
(deny network*)
(deny process-exec)
(allow process-exec (literal {json.dumps(PY)}) (subpath {json.dumps(PY_PREFIX)}))
(deny file-write*)
(allow file-write* (subpath {s}) (literal "/dev/null"))
(deny file-read*)
(allow file-read-metadata)
(allow file-read* {reads} (literal {json.dumps(PY)}) (literal "/"))
"""


def run_sandboxed(code, files=None, workroot=None, copy_dir=None):
    """Runs code in a fresh scratch folder holding `files` (and a copy of `copy_dir`, if given).
    Returns {"exit", "stdout", "stderr", "files"}; exit -1 is a timeout, -2 means no sandbox here."""
    if not available():
        return {"exit": -2, "stdout": "", "stderr": "no sandbox on this computer (needs macOS sandbox-exec)", "files": []}
    base = os.path.join(os.path.realpath(workroot or os.getcwd()), ".sandbox")
    scratch = os.path.join(base, uuid.uuid4().hex[:12])
    try:
        if copy_dir:
            shutil.copytree(copy_dir, scratch, symlinks=True, ignore=shutil.ignore_patterns(".sandbox", "__pycache__", ".git"))
        else:
            os.makedirs(scratch)
        for name, body in (files or {}).items():
            with open(os.path.join(scratch, os.path.basename(str(name)) or "input.txt"), "w", encoding="utf-8") as fh:
                fh.write(str(body))
        env = {"PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8", "HOME": scratch, "TMPDIR": scratch,
               "PYTHONDONTWRITEBYTECODE": "1", "PYTHONHASHSEED": "0", "PYTHONNOUSERSITE": "1"}
        # Not -I: it would ignore PYTHONHASHSEED; the environment is already ours alone, and -s drops user site-packages.
        cmd = [SANDBOX_EXEC, "-p", _profile(scratch), PY, "-s", "-B", "-c", PRELUDE]
        try:
            r = subprocess.run(cmd, input=code, capture_output=True, text=True, timeout=WALL_S, cwd=scratch, env=env)
            out = {"exit": r.returncode, "stdout": r.stdout[-OUT_MAX:], "stderr": r.stderr[-OUT_MAX:]}
        except subprocess.TimeoutExpired:
            out = {"exit": -1, "stdout": "", "stderr": f"timeout after {WALL_S}s"}
        out["files"] = sorted(os.listdir(scratch))
        return out
    finally:
        shutil.rmtree(scratch, ignore_errors=True)
        try:
            os.rmdir(base)
        except OSError:
            pass


class SandboxAgent(BasicAgent):
    def __init__(self):
        self.name = "Sandbox"
        self.metadata = {
            "name": self.name,
            "description": ("Run Python (standard library only) with no network, no access to the person's files and a "
                            "15 s CPU limit; returns stdout/stderr. Pass small inputs as files={name: text}; print() your "
                            "results. Use it for any counting, summing, dates, medians or exact money math."),
            "parameters": {"type": "object", "properties": {
                "code": {"type": "string", "description": "Python program; read its input files from the working folder; print results."},
                "files": {"type": "object", "description": "Optional {filename: text} inputs."}},
                "required": ["code"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, code="", files=None, home=None, **kwargs):
        try:
            res = run_sandboxed(code, files if isinstance(files, dict) else None, home or os.getcwd())
        except Exception as e:
            res = {"exit": -2, "stdout": "", "stderr": f"{type(e).__name__}: {e}"}
        return json.dumps(res, ensure_ascii=False)
