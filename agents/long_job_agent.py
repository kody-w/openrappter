"""LongJob: OpenRappter does a long job by itself, with its own deck of abilities, while the person goes on talking.

"Work through my downloads folder until it is sorted", "do these three things at the same time and tell me when they are
done", "how is that job going?", "stop it". OpenRappter does the work (src/play.rs); this file only passes the words on.
Standard library only.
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
    "name": "@openrappter/long_job_agent",
    "version": "1.0.0",
    "display_name": "Long Job",
    "description": "Do a long job in the background, with its own deck of abilities, and show what came of it.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}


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


class LongJobAgent(BasicAgent):
    def __init__(self):
        self.name = "LongJob"
        self.metadata = {
            "name": self.name,
            "description": (
                "Do a job that takes many steps by itself in the background, on this computer, while the person goes on talking; several run at the same time. "
                "Use it when the person asks for work that goes on until it is done, for several jobs at once, or asks how such a job stands, to change something in it, or to stop it. "
                "Never for something that can be answered now."),
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["start", "list", "tell", "stop", "decks"], "description": "start: begin. list: how the jobs stand. tell: pass on what the person wants changed or added in one that is under way. stop: end one. decks: which decks there are."},
                    "jobs": {"type": "array", "items": {"type": "string"}, "description": (
                        "For start: each job whole, in the person's words, with every name, place and limit it needs, because it does not see this talk. Several run side by side.")},
                    "deck": {"type": "string", "description": "For start: a deck the person named. Left out, it picks its own abilities."},
                    "id": {"type": "string", "description": "For tell and stop: the job's id from list."},
                    "words": {"type": "string", "description": "For tell: what the person says about it, whole, in their words."},
                },
                "required": ["action"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        p = program()
        if not p:
            return json.dumps({"status": "error", "message": "I was started without my own hands. Close me and open me again."})
        action = kwargs.get("action") if kwargs.get("action") in ("start", "list", "tell", "stop", "decks") else "list"
        args = [p, "--play", action]
        if action == "start":
            jobs = kwargs.get("jobs") or []
            jobs = [j.strip() for j in ([jobs] if isinstance(jobs, str) else jobs) if isinstance(j, str) and j.strip() and not j.strip().startswith("--")]
            if not jobs:
                return json.dumps({"status": "error", "message": "Say what the job is."})
            if isinstance(kwargs.get("deck"), str) and kwargs["deck"].strip():
                args += ["--deck", kwargs["deck"].strip()]
            args += jobs[:16]
        elif action == "stop":
            args.append(str(kwargs.get("id") or ""))
        elif action == "tell":
            words = str(kwargs.get("words") or "").strip()
            if not words:
                return json.dumps({"status": "error", "message": "Say what the job should be told."})
            args += [str(kwargs.get("id") or ""), words]
        try:
            out = subprocess.run(args, capture_output=True, timeout=30, stdin=subprocess.DEVNULL)
        except (OSError, subprocess.TimeoutExpired):
            return json.dumps({"status": "error", "message": "I could not reach my own hands just now."})
        words = out.stdout.decode("utf-8", "replace").strip()
        return json.dumps({"status": "success" if out.returncode == 0 else "error", "message": words[:20000]})
