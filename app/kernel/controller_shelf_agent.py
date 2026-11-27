"""ControllerShelf: OpenRappter's own tools come first; only when none of them can do the job does it reach for an
already built Brainstem controller on this Mac (buy from the warehouse before
building, simple is better). The controllers are never loaded into normal chats; this one tool finds one and runs it.
Like Linux loadable modules: a small always-on core, the rest loaded on need.
Built = a folder under ~/.openrappter/controllers (or the owner's controllers folder, or listed in ~/.openrappter/controllers.txt) with its *_agent.py,
tests.json and a non-empty proof/. OpenRappterProof is left out (it drives OpenRappter itself)."""
import glob, importlib.util, json, os, re, sys
from agents.basic_agent import BasicAgent
ROOTS = [os.path.expanduser("~/.openrappter/controllers"), os.path.expanduser("~/Wildhaven/controllers")]
EXTRA = os.path.expanduser("~/.openrappter/controllers.txt")
SKIP = {"openrappter_proof_agent.py"}

def _built():
    dirs = [os.path.join(r, d) for r in ROOTS if os.path.isdir(r) for d in sorted(os.listdir(r))]
    try: dirs += [os.path.expanduser(l.strip()) for l in open(EXTRA) if l.strip() and not l.startswith("#")]
    except OSError: pass
    out = []
    for d in dirs:
        p = os.path.join(d, "proof")
        if os.path.isfile(os.path.join(d, "tests.json")) and os.path.isdir(p) and os.listdir(p):
            out += [f for f in sorted(glob.glob(os.path.join(d, "*_agent.py"))) if os.path.basename(f) not in SKIP]
    # The creature's own tools moved off the always-on list sit in agents/kept beside this file: the owner's own,
    # so no tests or proof are asked of them.
    kept = os.path.join(os.path.dirname(os.path.abspath(__file__)), "kept")
    return sorted(glob.glob(os.path.join(kept, "*_agent.py"))) + out   # the creature's own come first

def _load(path):
    spec = importlib.util.spec_from_file_location("shelf_" + os.path.basename(path)[:-3], path)
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    for v in vars(m).values():
        if isinstance(v, type) and issubclass(v, BasicAgent) and v is not BasicAgent:
            return v()
    return None

class ControllerShelfAgent(BasicAgent):
    def __init__(self):
        self.name = "ControllerShelf"
        self.metadata = {"name": self.name,
            "description": "Ready-made tools on this Mac for jobs none of your other tools can do (whatever controllers the owner has "
                           "built on this Mac: music, pictures, films, reports and more). Use ONLY when no other tool fits. First call action 'find' with the job in "
                           "plain words; it lists matching tools and the inputs each takes. Then call action 'use' with the "
                           "tool's name and its inputs.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["find", "use"]},
                "job": {"type": "string", "description": "find: the job in plain words."},
                "tool": {"type": "string", "description": "use: the tool's name from find."},
                "inputs": {"type": "object", "description": "use: the tool's own inputs, as find listed them."}},
                "required": ["action"]}}
        # The shelf names what it holds (name and first few words), so a plain job goes straight to 'use' in one trip.
        try:
            held = []
            for f in _built():
                try:
                    a = _load(f)
                    if a: held.append(a.name + (": " + " ".join(a.metadata.get("description", "").split()[:9]) if "/kept/" in f else " (controller)"))
                except Exception:
                    pass
            if held:
                self.metadata["description"] += " On the shelf now (listed best-first: the creature's own tools, then the heavier controllers; pick the FIRST that fits; a controller only when none of the creature's own tools does the job, and call 'use' directly, inputs may be {}): " + "; ".join(held)
        except Exception:
            pass
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="find", job="", tool="", inputs=None, **kw):
        tools = []
        for f in _built():
            try:
                a = _load(f)
                if a: tools.append(a)
            except Exception as e:
                continue
        if action == "use":
            a = next((t for t in tools if t.name.lower() == (tool or "").lower()), None)
            if not a: return json.dumps({"ok": False, "why": f"no built tool named {tool!r}", "have": [t.name for t in tools]})
            r = a.perform(**(inputs or {}))
            return r if isinstance(r, str) else json.dumps(r)
        words = set(re.findall(r"[a-z]{3,}", (job or "").lower()))
        def score(t): return len(words & set(re.findall(r"[a-z]{3,}", (t.name + " " + t.metadata.get("description", "")).lower())))
        ranked = sorted(tools, key=score, reverse=True)
        pick = [t for t in ranked if score(t) > 0][:3] or ranked
        return json.dumps({"tools": [{"name": t.name, "does": t.metadata.get("description", "")[:300],
                                      "inputs": t.metadata.get("parameters", {}).get("properties", {})} for t in pick]})
