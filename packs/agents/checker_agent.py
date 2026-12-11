"""checker_agent.py: an independent reviewer. It re-runs the tests itself and says "verified" or "not verified".

It trusts no one's claim, including the Builder's: only the exit code of a command it ran counts. No shell is used.
Standard library only.
"""
import json
import os
import re
import shlex
import subprocess
import sys
import time

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/checker_agent",
    "version": "1.0.0",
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


def check(workspace, command="", timeout=120, claim=""):
    ws = os.path.realpath(os.path.expanduser(workspace))
    argv = shlex.split(command) if command else [sys.executable, "-m", "unittest", "discover", "-s", ".", "-p", "test*.py"]
    start = time.time()
    try:
        p = subprocess.run(argv, cwd=ws, capture_output=True, text=True, timeout=timeout)
        code, out = p.returncode, (p.stdout + p.stderr)
    except subprocess.TimeoutExpired:
        code, out = None, f"timed out after {timeout}s"
    except OSError as e:
        code, out = None, f"could not run: {e}"
    failing = [f"{m[2]}.{m[1]}" for m in FAIL_LINE.findall(out)] + PYTEST_FAIL.findall(out)
    verdict = "verified" if code == 0 else "not verified"
    said_pass = bool(re.search(r"\b(pass(es|ed)?|done|works|fixed|green)\b", claim, re.I))
    res = {"verdict": verdict, "exit_code": code, "command": " ".join(argv), "seconds": round(time.time() - start, 2),
           "failing": failing, "tail": "\n".join(out.strip().splitlines()[-12:])}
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
                            "unittest discovery; or 'command', no shell) and answers verdict 'verified' only when the "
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
