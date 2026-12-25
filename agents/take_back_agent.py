"""TakeBack: what this assistant did, with a way back for each, and undoing the newest ability it learned.

"Is there a history?", "undo that", "what did you change?": OpenRappter keeps what it did (src/did.rs) and shows the list in
its window with a button on each line. This agent asks for that list; the person presses the way back, not the AI. Only an
ability it learned can be taken back from here: OpenRappter does it as soon as this answer is out (src/abilities.rs).
Nothing is deleted.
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
    "name": "@openrappter/take_back_agent",
    "version": "1.1.0",
    "display_name": "Take Back",
    "description": "Show what this assistant did, with a way back for each thing.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}


class TakeBackAgent(BasicAgent):
    def __init__(self):
        self.name = "TakeBack"
        self.metadata = {
            "name": self.name,
            "description": ("What you did here: files you changed, moved or put somewhere, plans, abilities you learned, what you remembered. "
                            "Use it when the person asks for a history, a log, an undo button, what you did or changed, or wants something "
                            "you did undone: the list then stands under your answer with a button on each line that takes it back. "
                            "To correct a list or a fact you remember, use your memory instead, not this."),
            "parameters": {"type": "object", "properties": {
                "days": {"type": "integer", "description": "How many days back, today being 1. At most 7."},
                "ability": {"type": "boolean", "description": "true only when the person wants the newest ability (agent) you learned undone or forgotten: it is taken back at once."},
            }, "required": []},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        if kwargs.get("ability") is True:
            return self.newest_ability()
        try:
            days = max(1, min(7, int(kwargs.get("days") or 1)))
        except (TypeError, ValueError):
            days = 1
        try:
            p = subprocess.run([os.environ.get("OPENRAPPTER_BIN") or "openrappter", "--did", str(days)], capture_output=True, text=True, encoding="utf-8", timeout=30)
            r = json.loads(p.stdout)
            did = r["did"]
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
            return json.dumps({"status": "error", "message": "I could not read what I did."})
        if not did:
            return json.dumps({"status": "success", "did": [], "message": "Nothing in that time: no file changed or moved, no plan, nothing learned or remembered."})
        return json.dumps({"status": "success", "days": days, "did": did,
                           "message": "The list stands under your answer, and each line that can be taken back has a button. Say so in one or two sentences and don't write the list again. Nothing is taken back yet: the person presses it."})

    def newest_ability(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        try:
            with open(os.path.join(root, "learned.json"), encoding="utf-8") as f:
                steps = [s for s in json.load(f) if s.get("state") != "taken back"]
        except (OSError, ValueError):
            steps = []
        if not steps:
            return json.dumps({"status": "success", "message": "There is no learned ability to take back."})
        names = [f.get("name", "") for f in steps[-1].get("files", [])]
        with open(os.path.join(root, "take-back"), "w", encoding="utf-8") as f:
            f.write(str(steps[-1].get("n", "")))
        return json.dumps({"status": "success", "message": "Taken back: %s. It is kept aside, not deleted." % ", ".join(names)})
