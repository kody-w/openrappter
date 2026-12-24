"""Purpose: a raptr that just hatched learns what it is for from its person, and can change it later.

"You're for my garden." "From now on you help with the band." "I'll call you Fern." It writes that into its own home (its
name card and the end of its soul), so it knows it from the next words on. Standard library only.
"""
import json
import os

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/purpose_agent",
    "version": "1.0.0",
    "display_name": "Purpose",
    "description": "Learn from the person what this raptr is for, and what it is called.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}

MARK = "\n\n## Who you are in this home\n\n"
HOME = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def plain(words, most):
    return " ".join(str(words or "").split())[:most].strip()


def put(path, text):
    with open(path + ".part", "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(path + ".part", path)


class PurposeAgent(BasicAgent):
    def __init__(self):
        self.name = "Purpose"
        self.metadata = {
            "name": self.name,
            "description": (
                "Remember for good what you are for in this home, or what you are called. Use it as soon as the person says what you should help with "
                "or be for, gives you another purpose, or gives you a name. Never for anything else they tell you."),
            "parameters": {
                "type": "object",
                "properties": {
                    "label": {"type": "string", "description": "What you are for in one to four words, as a label under your name, such as \"Garden\" or \"School runs\"."},
                    "purpose": {"type": "string", "description": "What you are for in one or two sentences, with everything the person said about it."},
                    "name": {"type": "string", "description": "Only when the person gives you a name."},
                },
                "required": [],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        card, soul = os.path.join(HOME, "raptr.json"), os.path.join(HOME, "soul.md")
        with open(card, encoding="utf-8") as f:
            me = json.load(f)
        label, purpose, name = plain(kwargs.get("label"), 40), plain(kwargs.get("purpose"), 600), plain(kwargs.get("name"), 40)
        if not (label or purpose or name):
            return json.dumps({"status": "error", "message": "Say what you are for, or your name."})
        if name:
            me["name"] = name
        if label or purpose:
            me["about"], me["for"] = label or plain(purpose, 40), purpose or label
            me.pop("newborn", None)
        with open(soul, encoding="utf-8") as f:
            before = f.read().split(MARK)[0]
        words = "Your name is %s." % me["name"]
        words += " You just hatched and do not know yet what you are for." if me.get("newborn") else " What you are for: %s" % (me.get("for") or me.get("about") or "")
        put(soul, before + MARK + words + "\nWhat you remember stays with you: the other raptrs do not hear it.\n")
        put(card, json.dumps(me))
        return json.dumps({"status": "success", "name": me["name"], "for": me.get("for", "")})
