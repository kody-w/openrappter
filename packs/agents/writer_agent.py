"""writer_agent.py: turns the Director's beats into a short script, one line per character, plus a narrator.

The characters are the pack's rooms. Lines are written from what each room really did; the writer adds only
framing (a cold open and a sign-off), never new facts. Standard library only.
"""
import json

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/writer_agent",
    "version": "1.0.0",
    "display_name": "Writer",
    "description": "Turns a pack's beats into a short script with each room as a character and a narrator.",
    "author": "OpenRappter",
    "category": "content",
    "tags": ["content", "script"],
    "requires_env": [],
    "example_call": "Write a 30-second script from these beats.",
}

LINES = {
    "handoff": "{what}. Over to you.",
    "clash": "Hold on. {what}.",
    "catch": "{what}!",
    "resolve": "{what}. Now it holds up.",
}


def script(beats, title="", narrator="Narrator", full=False):
    """The story beats by default; full=True scripts the whole timeline (for the long cut)."""
    cast = beats.get("cast", [])
    title = title or "My AIs, at work"
    lines = [{"who": narrator, "text": f"{title}. {len(cast)} AIs, one job. Here's what happened."}]
    for b in beats.get("timeline" if full else "beats", []) or beats.get("beats", []):
        what = b["what"][:1].upper() + b["what"][1:]
        lines.append({"who": b["who"], "text": LINES[b["kind"]].format(what=what.rstrip(".")), "beat": b["kind"]})
    lines.append({"who": narrator, "text": "Nobody took anybody's word for it. Made with AI."})
    return {"title": title, "cast": [narrator] + cast, "lines": lines}


class WriterAgent(BasicAgent):
    def __init__(self):
        self.name = "Writer"
        self.metadata = {
            "name": self.name,
            "description": ("Turns the Director's beats into a script: {title, cast, lines: [{who, text}]}. full=true "
                            "scripts the whole timeline for the long cut."),
            "parameters": {"type": "object", "properties": {
                "beats": {"type": "object"}, "title": {"type": "string"}, "full": {"type": "boolean"}},
                "required": ["beats"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, beats=None, title="", full=False, home=None, **kwargs):
        try:
            if isinstance(beats, str):
                beats = json.loads(beats)
            result = script(beats or {}, title, full=bool(full))
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
