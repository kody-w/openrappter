"""Health: how this computer is, in a few lines. It only reads, and needs no model."""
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
    "schema": "rapp-agent/1.0", "name": "@openrappter/health", "version": "1.0.0", "display_name": "Health",
    "description": "How this computer is: disk, load, memory and jobs that fail. Reads only.",
    "author": "openrappter", "tags": ["health", "disk", "computer"], "category": "devtools", "requires_env": [], "dependencies": ["@rapp/basic_agent"],
}

GB = 1e9
TIGHT = 10  # Under this much room an update or a night of logs can fail.


def said(*cmd):
    try:
        it = subprocess.run(cmd, capture_output=True, text=True, timeout=10, stdin=subprocess.DEVNULL)
        return it.stdout if it.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        return None


def failing():
    """How many background jobs of this person ended badly; None when nobody can say."""
    if sys.platform == "darwin":
        own = {p.stem for p in (Path.home() / "Library/LaunchAgents").glob("*.plist")}
        rows = [line.split("\t") for line in (said("/bin/launchctl", "list") or "").splitlines()[1:]]
        return sum(1 for r in rows if len(r) == 3 and r[2] in own and r[0] == "-" and r[1].isdigit() and r[1] != "0") if rows else None
    if sys.platform.startswith("linux") and shutil.which("systemctl"):
        rows = said("systemctl", "--user", "--failed", "--plain", "--no-legend")  # A server may have no session to ask.
        return None if rows is None else len(rows.splitlines())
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


class HealthAgent(BasicAgent):
    def __init__(self):
        self.name = "Health"
        self.metadata = {"name": self.name, "description": "How the computer you live on is right now: room on the disk, load, memory, background jobs that fail, and what to do about it. Reads only.",
                         "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["look"], "description": "look"}}, "required": []}}
        super().__init__(self.name, self.metadata)

    def perform(self, **kwargs):
        lines, todo, unseen = [], [], []
        disk = shutil.disk_usage(Path.home())
        lines.append(f"Disk: {disk.free / GB:.0f} of {disk.total / GB:.0f} GB free.")
        if disk.free < TIGHT * GB:
            todo.append("The disk is tight: CleanUp look" + (", then ColdStore look." if sys.platform != "win32" else "."))
        if hasattr(os, "getloadavg"):
            load, cores = os.getloadavg()[0], os.cpu_count() or 1
            lines.append(f"Load: {load:.1f} for {cores} cores.")
            if load > 2 * cores:
                todo.append("It is very busy.")
        else:
            unseen.append("load")
        free = []
        if sys.platform == "darwin":
            free = [w for w in (said("/usr/bin/memory_pressure", "-Q") or "").split() if w.endswith("%")]
            if free:
                lines.append(f"Memory: {free[-1]} available.")
                if int(free[-1][:-1]) < 15:
                    todo.append("Memory is short: close what is not needed.")
        if not free:
            unseen.append("memory")
        bad = failing()
        if bad:
            lines.append(f"Jobs: {bad} ended badly.")
            todo.append("Jobs look says which.")
        elif bad == 0:
            lines.append("Jobs: none known to fail.")
        else:
            unseen.append("background jobs")
        if unseen:  # "Nothing needs a hand" is only about what was looked at.
            lines.append(f"Not looked at, this computer does not tell me: {', '.join(unseen)}.")
        cron = about_cron()
        if cron:
            lines.append(cron)
        return json.dumps({"status": "success", "message": "\n".join(lines + (todo or ["Nothing needs a hand."])), "well": not todo})


if __name__ == "__main__":
    print(json.loads(HealthAgent().perform(**json.loads(sys.argv[1] if len(sys.argv) > 1 else "{}")))["message"])
