"""verifier_agent.py: nothing is "done" until it is checked. Files exist, tests pass, every produced URL answers.

It reads the files the run produced, finds every http(s) URL in them and probes each one (HEAD, then GET), runs
the tests itself (no shell), and checks every expected file is really there. done is true only when every check
passes; each failure comes back as a refusal such as "link 404". Standard library only.
"""
import json
import os
import re
import shlex
import subprocess
import sys
import urllib.error
import urllib.request

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/verifier_agent",
    "version": "1.0.0",
    "display_name": "Verifier",
    "description": "Before anything is called done: probes every produced URL, runs the tests, checks the files exist.",
    "tags": ["verify", "links", "tests", "company"],
    "requires_env": [],
    "example_call": "Verify the prototype before we call it done.",
}

URL = re.compile(r"https?://[^\s<>\"')\]]+")


def urls(paths):
    found = []
    for p in paths:
        try:
            with open(p, encoding="utf-8", errors="replace") as f:
                for u in URL.findall(f.read()):
                    u = u.rstrip(".,;:")
                    if u not in found:
                        found.append(u)
        except OSError:
            pass
    return found


def probe(url, timeout=5):
    for method in ("HEAD", "GET"):
        req = urllib.request.Request(url, method=method, headers={"User-Agent": "openrappter-verifier/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, ""
        except urllib.error.HTTPError as e:
            if method == "HEAD" and e.code in (403, 405, 501):
                continue
            return e.code, f"link {e.code}"
        except Exception as e:
            return None, f"link unreachable ({type(e).__name__})"
    return None, "link unreachable"


def run_tests(workspace, command="", timeout=120):
    argv = shlex.split(command) if command else [sys.executable, "-m", "unittest", "discover", "-s", ".", "-p", "test*.py"]
    try:
        p = subprocess.run(argv, cwd=workspace, capture_output=True, text=True, timeout=timeout)
        return p.returncode == 0, "" if p.returncode == 0 else f"tests fail (exit {p.returncode})"
    except subprocess.TimeoutExpired:
        return False, f"tests timed out after {timeout}s"
    except OSError as e:
        return False, f"tests could not run: {e}"


def verify(workspace, expect=(), scan=(), command="", timeout=5):
    ws = os.path.realpath(os.path.expanduser(workspace))
    checks = []
    for rel in expect:
        ok = os.path.isfile(os.path.join(ws, rel))
        checks.append({"kind": "file", "claim": f"{rel} exists", "ok": ok, "why": "" if ok else f"file missing: {rel}"})
    ok, why = run_tests(ws, command)
    checks.append({"kind": "tests", "claim": "The prototype's tests pass", "ok": ok, "why": why,
                   "evidence": "exit code 0, run by the verifier" if ok else ""})
    for u in urls([p if os.path.isabs(p) else os.path.join(ws, p) for p in scan]):
        code, why = probe(u, timeout)
        good = code is not None and 200 <= code < 400
        checks.append({"kind": "link", "claim": u, "ok": good, "why": why, "evidence": f"HTTP {code}" if good else ""})
    return {"done": all(c["ok"] for c in checks), "checks": checks,
            "rejected": [f"REJECTED: {c['why']}" for c in checks if not c["ok"]]}


class VerifierAgent(BasicAgent):
    def __init__(self):
        self.name = "Verifier"
        self.metadata = {
            "name": self.name,
            "description": ("Done-gate. Given a workspace, 'expect' (files that must exist) and 'scan' (files whose "
                            "URLs must answer), runs the tests itself and probes every URL. done is true only when "
                            "every check passes; failures come back as 'REJECTED: link 404' and the like."),
            "parameters": {"type": "object", "properties": {
                "workspace": {"type": "string"}, "expect": {"type": "array", "items": {"type": "string"}},
                "scan": {"type": "array", "items": {"type": "string"}}, "command": {"type": "string"},
                "timeout": {"type": "integer"}},
                "required": ["workspace"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, workspace=".", expect=None, scan=None, command="", timeout=5, home=None, **kwargs):
        try:
            result = verify(workspace, expect or [], scan or [], command, int(timeout))
        except Exception as e:
            result = {"done": False, "checks": [], "rejected": [f"REJECTED: verifier error {type(e).__name__}"], "error": str(e)}
        return json.dumps(result)
