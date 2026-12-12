"""checker_agent.py: an independent reviewer. It re-runs the tests itself and says "verified" or "not verified".

It trusts no one's claim, including the Builder's: only the exit code of a command it ran counts. No shell is used.
The default test run is deterministic and sandboxed when the Sandbox is next to it (macOS): a copy of the workspace,
no network, no access to other files, a fixed hash seed and a time limit, so the tests can't touch your computer.
Standard library only.
"""
import json
import os
import re
import shlex
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    import sandbox_agent
except Exception:
    sandbox_agent = None

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/checker_agent",
    "version": "1.1.0",
    "display_name": "Checker",
    "description": "Re-runs the tests itself and answers verified or not verified, with the failing tests named.",
    "author": "OpenRappter",
    "category": "development",
    "tags": ["code", "review", "tests"],
    "requires_env": [],
    "example_call": "Check the work in my project folder.",
}

FAIL_LINE = re.compile(r"^(FAIL|ERROR): (\S+) \(([^)]+)\)", re.M)
PYTEST_FAIL = re.compile(r"^FAILED (\S+::\S+)", re.M)


UNITTEST = ("import sys, unittest\n"
            "unittest.main(module=None, argv=['unittest', 'discover', '-s', '.', '-p', 'test*.py'])\n")


def evidence(out, ws, limit=4000):
    """What a fixer needs: each failure's traceback (not just the last lines), and the workspace files it runs through."""
    blocks = re.split(r"^={20,}$", out, flags=re.M)
    tb = "\n".join(b.strip() for b in blocks if re.match(r"\s*(FAIL|ERROR):", b))[:limit]
    files = sorted({os.path.basename(f) for f in re.findall(r'File "([^"]+)"', out)
                    if not os.path.realpath(f).startswith(os.path.realpath(sys.base_prefix))})
    return (tb or out[-limit:]) + ("\nFiles in the failure: " + ", ".join(files) if files else "")


def _run(argv, ws, timeout):
    try:
        p = subprocess.run(argv, cwd=ws, capture_output=True, text=True, timeout=timeout,
                           env={**os.environ, "PYTHONHASHSEED": "0", "PYTHONDONTWRITEBYTECODE": "1"})
        return p.returncode, p.stdout + p.stderr
    except subprocess.TimeoutExpired:
        return None, f"timed out after {timeout}s"
    except OSError as e:
        return None, f"could not run: {e}"


def check(workspace, command="", timeout=120, claim=""):
    ws = os.path.realpath(os.path.expanduser(workspace))
    start = time.time()
    sandboxed = not command and sandbox_agent is not None and sandbox_agent.available()
    if sandboxed:
        argv = ["python", "-m", "unittest", "discover", "-s", ".", "-p", "test*.py"]
        r = sandbox_agent.run_sandboxed(UNITTEST, copy_dir=ws, workroot=os.path.dirname(ws))
        code = r["exit"] if r["exit"] >= 0 else None
        out = r["stdout"] + r["stderr"]
    else:
        argv = shlex.split(command) if command else [sys.executable, "-m", "unittest", "discover", "-s", ".", "-p", "test*.py"]
        code, out = _run(argv, ws, timeout)
    failing = [f"{m[2]}.{m[1]}" for m in FAIL_LINE.findall(out)] + PYTEST_FAIL.findall(out)
    ran = re.search(r"^Ran (\d+) tests?", out, re.M)
    # Zero tests found is not a pass.
    verdict = "verified" if code == 0 and not (ran and ran.group(1) == "0") else "not verified"
    said_pass = bool(re.search(r"\b(pass(es|ed)?|done|works|fixed|green)\b", claim, re.I))
    res = {"verdict": verdict, "exit_code": code, "command": " ".join(argv), "sandboxed": sandboxed,
           "seconds": round(time.time() - start, 2), "failing": failing,
           "tail": "\n".join(out.strip().splitlines()[-12:])}
    if verdict != "verified":
        res["evidence"] = evidence(out, ws)
    if claim:
        res["claim"] = claim
        res["claim_holds"] = (verdict == "verified") or not said_pass
    return res


class CheckerAgent(BasicAgent):
    def __init__(self):
        self.name = "Checker"
        self.metadata = {
            "name": self.name,
            "description": ("Independent reviewer. action=check runs the tests in a workspace itself (default: python "
                            "unittest discovery, sandboxed; or 'command', no shell) and answers verdict 'verified' only when the "
                            "command exits 0, else 'not verified' with failing tests. Pass 'claim' to test someone's claim."),
            "parameters": {"type": "object", "properties": {
                "workspace": {"type": "string"}, "command": {"type": "string"},
                "claim": {"type": "string", "description": "What someone said about the work."},
                "timeout": {"type": "integer"}},
                "required": ["workspace"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, workspace="", command="", claim="", timeout=120, home=None, **kwargs):
        try:
            if not workspace or not os.path.isdir(os.path.expanduser(workspace)):
                raise ValueError(f"no workspace folder {workspace!r} to check")
            result = check(workspace, command, int(timeout), claim)
        except Exception as e:
            result = {"verdict": "not verified", "error": f"{type(e).__name__}: {e}"}
        return json.dumps(result)
