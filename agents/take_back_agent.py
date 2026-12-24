"""TakeBack: undo the newest ability this assistant learned, when the person asks for it.

OpenRappter writes down every ability it learns (learned.json in its mind's folder). This agent only asks for the newest
one to be taken back; OpenRappter does it as soon as this answer is out (src/abilities.rs). Nothing is deleted.
"""
import json
import os

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/take_back_agent",
    "version": "1.0.0",
    "display_name": "Take Back",
    "description": "Undo the newest ability this assistant learned.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}


class TakeBackAgent(BasicAgent):
    def __init__(self):
        self.name = "TakeBack"
        self.metadata = {
            "name": self.name,
            "description": ("Undo the newest ability (agent) you learned or changed. Use it only when the person asks to undo, "
                            "take back or forget an ability you just learned. Not for memories."),
            "parameters": {"type": "object", "properties": {}, "required": []},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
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
