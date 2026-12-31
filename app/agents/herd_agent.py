"""Herd: the person's own raptr asks others on this computer, several side by side, and brings back what each said.

Each raptr has its own memory and its own cards. With this one, the person can stay in one talk: what belongs to Rex goes to
Rex, and Rex keeps it. Only the person's own raptr has it, so none of the others can ask around.
"""
import json
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/herd_agent",
    "version": "1.3.0",
    "display_name": "Herd",
    "description": "Ask one or more dinos of the herd on this computer, with what it knows and its own cards.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}

MOST = 6   # raptrs asked at once
HOME = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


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


def others():
    """The raptrs beside this one, by name, with what each is for. A home at work on one long job is none of them."""
    found, homes = [], os.path.dirname(HOME)
    try:
        there = sorted(os.listdir(homes))
    except OSError:
        return found
    for g in there:
        if g == os.path.basename(HOME):
            continue
        try:
            with open(os.path.join(homes, g, "raptr.json"), encoding="utf-8") as f:
                r = json.load(f)
        except (OSError, ValueError):
            continue
        name = " ".join(str(r.get("name") or "").split())[:40]
        if name and not r.get("play"):
            found.append((name, " ".join(str(r.get("for") or r.get("about") or "").split())[:120]))
    return found[:24]


def ask(p, name, words):
    try:
        out = subprocess.run([p, "--herd-ask", name], input=words.encode("utf-8"), capture_output=True, timeout=600)
    except (OSError, subprocess.TimeoutExpired):
        return {"status": "error", "dino": name, "message": "%s did not answer." % name}
    said = out.stdout.decode("utf-8", "replace").strip()
    ok = out.returncode == 0 and bool(said)
    return {"status": "success" if ok else "error", "dino": name, "message": (said or "%s did not answer." % name)[:20000]}


class HerdAgent(BasicAgent):
    def __init__(self):
        self.name = "Herd"
        there = others()
        who = "; ".join(n + (": " + what if what else "") for n, what in there) or "none yet"
        self.metadata = {
            "name": self.name,
            "description": (
                "Ask one or several of the person's dinos on this computer; several are asked at the same time. Each has its own memory and its own cards, and you do not know what they know. "
                "The others are: " + who + ". "
                "Each can work things out and run tests as you can, and opens the files and folders the person gave you when your words name them. "
                "Use it when the person names one of them, or asks or tells you something that plainly belongs to what one or more of them are for, "
                "and when they want a check by somebody other than you: then ask one before you do that work yourself, with the name of the file or folder and what to check, and never what you expect to come out. "
                "If the person wants a dino of its own for that, they hatch it with New dino, under your name at the top. "
                "For anything else answer yourself. Say in your answer which dino each thing came from, and where two of them do not agree, say so."),
            "parameters": {
                "type": "object",
                "properties": {
                    "asks": {"type": "array", "minItems": 1, "maxItems": MOST, "description": "One entry for each dino to ask.", "items": {
                        "type": "object",
                        "properties": {
                            "dino": {"type": "string", "description": "Its name, exactly.", **({"enum": [n for n, _ in there]} if there else {})},
                            "words": {"type": "string", "description": "What to ask or tell it, whole, with every name, date and number the person gave: it does not hear this talk."},
                        },
                        "required": ["dino", "words"],
                    }},
                },
                "required": ["asks"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        asks = kwargs.get("asks")
        if isinstance(asks, str):
            try:
                asks = json.loads(asks)
            except ValueError:
                asks = None
        if not isinstance(asks, list):
            asks = [asks if isinstance(asks, dict) else kwargs]   # one, said plainly: dino and words
        todo = {}
        for a in asks:
            name, words = (str(a.get(k) or a.get(old) or "").strip() for k, old in (("dino", "raptr"), ("words", ""))) if isinstance(a, dict) else ("", "")   # talks from before 4.51 say raptr
            if not name or not words:
                return json.dumps({"status": "error", "message": "Say which dino, and what to ask it."})
            # Two questions for one raptr are one: its talk goes on one step at a time.
            todo[name] = todo[name] + "\n\n" + words if name in todo else words
        if not todo:
            return json.dumps({"status": "error", "message": "Say which dino, and what to ask it."})
        if len(todo) > MOST:
            return json.dumps({"status": "error", "message": "At most %d at once." % MOST})
        p = program()
        if not p:
            return json.dumps({"status": "error", "message": "I was started without my own hands. Close me and open me again."})
        with ThreadPoolExecutor(len(todo)) as side_by_side:
            said = list(side_by_side.map(lambda a: ask(p, *a), todo.items()))
        if len(said) == 1:
            return json.dumps(said[0], ensure_ascii=False)
        good = sum(a["status"] == "success" for a in said)
        return json.dumps({"status": "success" if good else "error", "message": "%d of %d answered." % (good, len(said)), "answers": said}, ensure_ascii=False)
