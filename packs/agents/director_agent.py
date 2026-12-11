"""director_agent.py: finds the dramatic beats in a pack's own record: who did what, where it went wrong, who caught it.

Reads a Synapse root's public files only: homes/<guid>/soul.md (for each room's name), synapse/synapse.log and
synapse/books/<guid>.json. A beat is one moment worth showing: a hand-off, a clash (not verified, contradicted,
unverified, flagged, ask), a catch (the room that found it) and a resolution (verified, fixed, done).
Standard library only.
"""
import json
import os
import re

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/director_agent",
    "version": "1.0.0",
    "display_name": "Director",
    "description": "Finds the dramatic beats (hand-offs, clashes, catches, fixes) in your pack's own log and books.",
    "author": "OpenRappter",
    "category": "content",
    "tags": ["content", "story"],
    "requires_env": [],
    "example_call": "Find the best moments from my last pack run.",
}

CLASH = re.compile(r"not.verified|contradicted|unverified|unsupported|flagged|caught|missed|ask|fail|bug|hold", re.I)
FIX = re.compile(r"\bverified\b|fixed|remembered|done|hatched|kept|redraft", re.I)


def title_of(root, guid):
    try:
        with open(os.path.join(root, "homes", guid, "soul.md"), encoding="utf-8") as f:
            line = next(l for l in f if l.strip())
        return re.sub(r"\s*\(.*\)\s*$", "", line.lstrip("# ").strip())
    except (OSError, StopIteration):
        return guid[:8]


def footage(root, guids=None):
    """Every book line and log event for the given rooms (all rooms if none), in time order."""
    state = os.path.join(root, "synapse")
    homes = guids or sorted(os.listdir(os.path.join(root, "homes")))
    names = {g: title_of(root, g) for g in homes}
    shots = []
    for g in homes:
        try:
            with open(os.path.join(state, "books", g + ".json"), encoding="utf-8") as f:
                for i, e in enumerate(json.load(f)):
                    if e.get("type") == "said":
                        shots.append({"ts": e["ts"], "n": i, "who": names[g], "said": e["data"].get("said", ""), "kind": "said"})
        except (OSError, ValueError):
            pass
    events = []
    try:
        with open(os.path.join(state, "synapse.log"), encoding="utf-8") as f:
            for line in f:
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                if e.get("home") in names and e.get("event") not in ("chat",) and not e["event"].startswith(("spare.", "zygote.", "cleaned.")):
                    events.append({"t": e.get("t", 0), "who": names[e["home"]], "said": e["event"].replace("_", " ").replace(".", " "), "kind": "event"})
    except OSError:
        pass
    return names, shots, events


def beats(root, guids=None, max_beats=8):
    names, shots, events = footage(root, guids)
    shots.sort(key=lambda s: (s["ts"], s["n"]))
    out, last_who = [], None
    for s in shots:
        kind = "clash" if CLASH.search(s["said"]) else "resolve" if FIX.search(s["said"]) else "handoff" if s["who"] != last_who else None
        if kind:
            out.append({"kind": kind, "who": s["who"], "what": s["said"]})
        last_who = s["who"]
    for e in events:
        if CLASH.search(e["said"]):
            out.append({"kind": "catch", "who": e["who"], "what": e["said"]})
        elif FIX.search(e["said"]):
            out.append({"kind": "resolve", "who": e["who"], "what": e["said"]})
    order = {"handoff": 0, "clash": 1, "catch": 2, "resolve": 3}
    # keep the story shape: the first hand-off, every clash/catch, the last resolution
    first = next((b for b in out if b["kind"] == "handoff"), None)
    middle = [b for b in out if b["kind"] in ("clash", "catch")]
    last = next((b for b in reversed(out) if b["kind"] == "resolve"), None)
    picked = ([first] if first else []) + middle[: max_beats - 2] + ([last] if last else [])
    timeline = []
    prev = None
    for s in shots:
        kind = "clash" if CLASH.search(s["said"]) else "resolve" if FIX.search(s["said"]) else "handoff"
        if (s["who"], s["said"]) != prev:
            timeline.append({"kind": kind, "who": s["who"], "what": s["said"]})
        prev = (s["who"], s["said"])
    seen, story = set(), []
    for b in picked:
        key = (b["who"], b["what"])
        if key not in seen:
            seen.add(key)
            story.append(b)
    return {"cast": sorted(set(names.values())), "beats": story, "timeline": timeline, "has_drama": any(b["kind"] in ("clash", "catch") for b in story),
            "order": [order[b["kind"]] for b in story]}


class DirectorAgent(BasicAgent):
    def __init__(self):
        self.name = "Director"
        self.metadata = {
            "name": self.name,
            "description": ("Reads a Synapse root's log and books (optionally only some room GUIDs) and returns the cast "
                            "and the beats: hand-off, clash, catch, resolve."),
            "parameters": {"type": "object", "properties": {
                "root": {"type": "string"}, "rooms": {"type": "array", "items": {"type": "string"}}},
                "required": ["root"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, root="", rooms=None, home=None, **kwargs):
        try:
            result = beats(os.path.expanduser(root), rooms)
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
