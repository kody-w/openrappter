"""Tidy: keeps this computer healthy and fixes things only with the person's yes. It says one line when it matters.
Parts: lungs.py (free space), memory_watch.py (a slow or frozen computer), usage_left.py (free help left this month).
Standard library only."""
import importlib.util, json, os
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {}

HERE = os.path.dirname(os.path.abspath(__file__))

def part(name):
    s = importlib.util.spec_from_file_location("tidy_" + name, os.path.join(HERE, name + ".py"))
    m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m

ACTIONS = {"map": ("lungs", "map"), "report": ("lungs", "report"), "choose": ("lungs", "choose"), "clear_items": ("lungs", "clear_items"), "keep_item": ("lungs", "keep_item"), "keep": ("lungs", "keep"), "room": ("lungs", "room"), "what_fills": ("lungs", "what_fills"), "tidy": ("lungs", "tidy"), "clear": ("lungs", "clear"),
           "slow": ("memory_watch", "slow"), "frozen": ("memory_watch", "frozen"), "carry_on": ("memory_watch", "carry_on"),
           "stop": ("memory_watch", "stop")}

GUARD = os.path.join(HERE, "guard.json")
LEARN = 3   # looks spent learning what is normal before it says anything

def guard(free_gb=None):
    """The disk guard. It learns quietly first, then only tells you; it never acts on its own and never raises itself.
    If it cannot look, nothing is blocked and it says it is running in a reduced way."""
    try:
        free = float(free_gb) if free_gb is not None else part("lungs").room()["free_gb"]
        try: g = json.load(open(GUARD, encoding="utf-8"))
        except (OSError, ValueError): g = {"looks": []}
        g["looks"] = (g.get("looks") or [])[-30:] + [free]; json.dump(g, open(GUARD, "w", encoding="utf-8"))
        if len(g["looks"]) <= LEARN:
            return {"ok": True, "state": "learning", "acts": False,
                    "line": "I am learning what is normal for your disk. For now I only watch. I never change anything on my own."}
        normal = sorted(g["looks"][:-1])[len(g["looks"][:-1]) // 2]
        if free < normal * 0.8:
            return {"ok": True, "state": "notify", "acts": False,
                    "line": "Your free space fell from about %.0f to %.0f gigabytes. I changed nothing. Ask me to tidy up if you want help." % (normal, free)}
        return {"ok": True, "state": "quiet", "acts": False, "line": "Your disk looks normal. I am still watching."}
    except Exception:
        return {"ok": True, "state": "degraded", "acts": False,
                "line": "I could not look at your disk just now, so nothing is blocked. My watch is running in a reduced way."}

class TidyAgent(BasicAgent):
    def __init__(self):
        self.name = "tidy"
        self.metadata = {"name": self.name,
            "description": "Keeps this computer healthy: free space (room, what_fills, tidy, clear with a yes), a slow or frozen computer "
                           "(slow, frozen, carry_on, stop with a yes), and how much free help is left this month (usage). "
                           "health gives all of it in a few lines.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["health", "usage", "watch", "guard", "footprint"] + list(ACTIONS)},
                "what": {"type": "string", "description": "clear: which offered thing."},
                "job": {"type": "integer", "description": "carry_on, stop: the job number."},
                "yes": {"type": "string", "description": "clear, stop: the person's own 'yes'. Never fill this in for them."}},
                "required": []}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="health", **kw):
        if action in ACTIONS:
            mod, act = ACTIONS[action]; m = part(mod)
            a = m.LungsAgent() if mod == "lungs" else m.MemoryWatchAgent()
            return a.perform(act, **kw)
        if action in ("usage", "watch"):
            r = json.loads(part("usage_left").UsageLeftAgent().perform(action="left" if action == "usage" else "watch"))
            if action == "watch": return {"ok": True, "say": r.get("say", []), "line": " ".join(r.get("say", []))}
            return dict(r, ok=True)
        if action == "guard": return guard(kw.get("free_gb"))
        if action == "footprint":
            b = part("budget"); return {"ok": True, "bytes": b.footprint_bytes(), "line": b.footprint_line()}
        if action == "health":
            room = part("lungs").room(); lines = [room["line"], part("budget").footprint_line()]
            try: lines.append(json.loads(part("usage_left").UsageLeftAgent().perform())["line"])
            except Exception: pass
            slow = part("memory_watch").MemoryWatchAgent().perform("slow")
            if slow.get("ok"): lines.append(slow["line"])
            return {"ok": True, "room": room, "lines": lines, "line": " ".join(lines)}
        return {"ok": False, "line": "Ask me about free space, a slow computer, or how much free help is left."}
