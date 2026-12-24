"""Lead: this computer gives a job to the person's other computers, and brings their answers back.

The person asks in plain words ("ask all my computers how full their disks are", "let the fastest one look it up",
"share these three jobs out"). Each computer asks its own person first; that yes can come from another of their machines.
OpenRappter does the work (src/hive.rs); this file only passes the words on. Standard library only.
"""
import json
import os
import subprocess

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/lead_agent",
    "version": "1.0.0",
    "display_name": "Lead",
    "description": "Give a job to the person's other computers and bring their answers back.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}

SHAPES = ["pack", "flock", "swarm", "hive"]


def program():
    # Only OpenRappter's own program, named by itself. Never whatever else shares the name.
    p = os.environ.get("OPENRAPPTER_BIN")
    if p and os.path.isfile(p):
        return p
    note = os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.expanduser("~/.openrappter"), "program")
    try:
        with open(note, encoding="utf-8") as f:
            p = f.read().strip()
    except OSError:
        return None
    return p if os.path.isfile(p) else None


class LeadAgent(BasicAgent):
    def __init__(self):
        self.name = "Lead"
        self.metadata = {
            "name": self.name,
            "description": (
                "Lead the person's other computers: see which ones are there, or give them a job and get their answers. "
                "Use it only when the person asks for their other computers, machines, raptrs, pack, flock, swarm or hive. "
                "Never pass a job on that itself came from another computer."),
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["who", "lead"], "description": "who: which computers are there. lead: give a job."},
                    "shape": {"type": "string", "enum": SHAPES, "description": (
                        "flock: every computer does the same job (\"all my computers\"). pack: one does it, the next if it fails. "
                        "swarm: all try, the first answer wins. hive: several jobs shared out.")},
                    "jobs": {"type": "array", "items": {"type": "string"}, "description": "The job in the person's words. Several only for a hive."},
                    "computers": {"type": "array", "items": {"type": "string"}, "description": "Only these, by name. Left out: all of them."},
                },
                "required": ["action"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        p = program()
        if not p:
            return json.dumps({"status": "error", "message": "I was started without my own hands. Close me and open me again."})
        args = [p, "--pack"]
        if kwargs.get("action") == "lead":
            jobs = [j for j in (kwargs.get("jobs") or []) if isinstance(j, str) and j.strip() and not j.startswith("--")]
            shape = kwargs.get("shape") if kwargs.get("shape") in SHAPES else ("hive" if len(jobs) > 1 else "flock")
            if not jobs:
                return json.dumps({"status": "error", "message": "Say what the job is."})
            args = [p, "--lead", "--wait", "150"]
            names = [c for c in (kwargs.get("computers") or []) if isinstance(c, str) and c.strip()]
            if names:
                args += ["--to", ",".join(names)]
            args += [shape] + jobs
        try:
            out = subprocess.run(args, capture_output=True, timeout=200, stdin=subprocess.DEVNULL)
        except (OSError, subprocess.TimeoutExpired):
            return json.dumps({"status": "error", "message": "That took too long. The cards on the other computers may still be open; ask me again in the same words."})
        words = out.stdout.decode("utf-8", "replace").strip()
        return json.dumps({"status": "success" if out.returncode == 0 else "error", "message": words[:20000]})
