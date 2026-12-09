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

ACTIONS = {"room": ("lungs", "room"), "what_fills": ("lungs", "what_fills"), "tidy": ("lungs", "tidy"), "clear": ("lungs", "clear"),
           "slow": ("memory_watch", "slow"), "frozen": ("memory_watch", "frozen"), "carry_on": ("memory_watch", "carry_on"),
           "stop": ("memory_watch", "stop")}

class TidyAgent(BasicAgent):
    def __init__(self):
        self.name = "tidy"
        self.metadata = {"name": self.name,
            "description": "Keeps this computer healthy: free space (room, what_fills, tidy, clear with a yes), a slow or frozen computer "
                           "(slow, frozen, carry_on, stop with a yes), and how much free help is left this month (usage). "
                           "health gives all of it in a few lines.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["health", "usage", "watch"] + list(ACTIONS)},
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
        if action == "health":
            room = part("lungs").room(); lines = [room["line"]]
            try: lines.append(json.loads(part("usage_left").UsageLeftAgent().perform())["line"])
            except Exception: pass
            slow = part("memory_watch").MemoryWatchAgent().perform("slow")
            if slow.get("ok"): lines.append(slow["line"])
            return {"ok": True, "room": room, "lines": lines, "line": " ".join(lines)}
        return {"ok": False, "line": "Ask me about free space, a slow computer, or how much free help is left."}
