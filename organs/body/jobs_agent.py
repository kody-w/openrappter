"""Jobs: background jobs of this person that ended badly, and starting them again. Needs no model."""
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            self.name, self.metadata = name, metadata

__manifest__ = {
    "schema": "rapp-agent/1.0", "name": "@openrappter/jobs", "version": "1.0.0", "display_name": "Jobs",
    "description": "Background jobs on this computer that fail, and starting them again after a yes.",
    "author": "openrappter", "tags": ["jobs", "launchd", "systemd"], "category": "devtools", "requires_env": [], "dependencies": ["@rapp/basic_agent"],
}


def answer(message, status="success", **more):
    return json.dumps({"status": status, "message": message, **more}, ensure_ascii=False)


def asks(title, detail, *about):
    """Nothing is done before a yes. The code stands for exactly this: when anything of it changes, the yes no longer counts.
    Only OpenRappter shows a card and keeps the code from the model. Anywhere else the model could say yes for the person, so there it is a no."""
    if os.environ.get("OPENRAPPTER_ASKS") != "1":
        return None, answer(f"{title}\n{detail}\nNothing is done: here nobody can ask the person without the model being able to answer for them. OpenRappter can, with the same words after: openrappter --task", "error")
    code = hashlib.sha256(json.dumps(about, sort_keys=True).encode()).hexdigest()[:16]
    return code, answer(f"{title}\n{detail}\nNothing is done yet. Only when the person says yes: the same call again with approved set to {code}.",
                        "asks", title=title, detail=detail, approved=code)


def run(*cmd):  # What came of it, also when it failed; None when it could not be started.
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=20, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        return None


def failing():
    """[(name, why)], or None when this system cannot be asked. OpenRappter looks after its own jobs itself."""
    if sys.platform == "darwin":
        own, out = {p.stem for p in (Path.home() / "Library/LaunchAgents").glob("*.plist")}, run("/bin/launchctl", "list")
        rows = [line.split("\t") for line in out.stdout.splitlines()[1:]] if out and out.returncode == 0 else None
        return None if rows is None else [(r[2], f"its last run ended with code {r[1]}") for r in rows
                                          if len(r) == 3 and r[2] in own and not r[2].startswith("com.openrappter.") and r[0] == "-" and r[1].isdigit() and r[1] != "0"]
    if sys.platform.startswith("linux") and shutil.which("systemctl"):
        out = run("systemctl", "--user", "--failed", "--plain", "--no-legend")
        # A server may have no session to ask. That is not "none fails".
        return None if out is None or out.returncode != 0 else [(line.split()[0], "systemd says it failed") for line in out.stdout.splitlines() if line.strip()]
    return None


def in_cron():
    """How many jobs stand in cron; None when it cannot be read. It keeps no record of how a run went, so they are only counted here."""
    if sys.platform == "win32" or not shutil.which("crontab"):
        return 0
    try:
        out = subprocess.run(("crontab", "-l"), capture_output=True, text=True, errors="replace", timeout=5, stdin=subprocess.DEVNULL, env={**os.environ, "LC_ALL": "C"})
    except (OSError, subprocess.TimeoutExpired):
        return None
    if out.returncode != 0:  # Having none ends the same way as not being allowed to look.
        return 0 if any(none in out.stderr.lower() for none in ("no crontab", "no such file or directory")) else None  # The second is busybox.
    return sum(1 for r in out.stdout.splitlines() if r.strip() and r.strip()[0] in "*@0123456789")


def about_cron(hint=" raptr device looks there too."):
    count = in_cron()
    return "" if count == 0 else "Not looked at: cron, which could not be read." if count is None else f"Not looked at: {count} job{'s' if count > 1 else ''} in cron.{hint}"


class JobsAgent(BasicAgent):
    def __init__(self):
        self.name = "Jobs"
        self.metadata = {"name": self.name, "description": "Background jobs on this computer that ended badly. look: which. restart: start them again; it asks first.",
                         "asks_first": ["restart"],
                         "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["look", "restart"], "description": "look changes nothing"},
                                        "query": {"type": "string", "description": "restart: only the job of this name"}, "approved": {"type": "string", "description": "The code from the first call, only after the person said yes."}}, "required": []}}
        super().__init__(self.name, self.metadata)

    def perform(self, action="look", query="", approved="", **kwargs):
        bad = failing()
        if bad is None:
            return answer("I cannot ask this computer about its background jobs, so I do not know whether one fails. This looks in more places: raptr device", "error")
        # Asked by another computer of the pack: how many, not which. The names are this person's own business.
        private = os.environ.get("OPENRAPPTER_FOR_MEMBER") == "1"
        if action != "restart":
            names = "" if private else "\n" + "\n".join(f"- {n}: {why}" for n, why in bad)
            count = f"{len(bad)} background job{'s' if len(bad) > 1 else ''} ended badly."
            cron = about_cron("" if private else " raptr device looks there too.")
            said = f"{count}{names}" + ("" if private else "\nTo start one again: Jobs restart, with its name. It asks first.") if bad else "No background job is known to fail."
            return answer(said + (f"\n{cron}" if cron else ""))
        chosen = [n for n, _ in bad if not query or n == query.strip()]
        if not chosen:
            return answer("No failing job has that name." if query else "None fails, so there is nothing to start again.", "error" if query else "success")
        code, question = asks(f"Start {len(chosen)} background job{'s' if len(chosen) > 1 else ''} again?", "\n".join(chosen), "restart", chosen)
        if not code or approved != code:
            return question
        done = [n for n in chosen if (r := run("/bin/launchctl", "kickstart", f"gui/{os.getuid()}/{n}") if sys.platform == "darwin" else run("systemctl", "--user", "restart", n)) and r.returncode == 0]
        return answer(f"Started {len(done)} of {len(chosen)} again. Jobs look says later whether they stay well.", "success" if done else "error")


if __name__ == "__main__":
    print(json.loads(JobsAgent().perform(**json.loads(sys.argv[1] if len(sys.argv) > 1 else "{}")))["message"])
