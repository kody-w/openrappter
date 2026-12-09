"""Record: keeps every run, lesson and version of every controller as a chain you can replay and export.
Old versions stay callable. A version lives in <controller>/versions/<n>/ (version 1 is the factory one). Standard library only."""
import glob, importlib.util, json, os, re, time
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {}

LESSONS = {"taught", "grown", "adapted", "kept", "undone", "born"}

def home(): return os.path.join(os.path.expanduser("~"), ".openrappter", "controllers")

def frames(name):
    out = []
    try:
        for l in open(os.path.join(home(), name, "chain.jsonl"), encoding="utf-8"):
            try: f = json.loads(l)
            except ValueError: continue
            out.append(f.get("body", f) if "body" in f and "kind" not in f else f)
    except OSError: pass
    return out

def names(): return sorted(d for d in os.listdir(home()) if os.path.isfile(os.path.join(home(), d, "controller.json"))) if os.path.isdir(home()) else []

def versions(name):
    d = os.path.join(home(), name, "versions")
    return sorted(int(v) for v in os.listdir(d) if v.isdigit()) if os.path.isdir(d) else []

def _agent_in(folder, name):
    p = os.path.join(folder, name.replace("-", "_") + "_agent.py")
    return p if os.path.isfile(p) else None

def call(name, version, **ask):
    """Runs an old version exactly as it was."""
    p = _agent_in(os.path.join(home(), name, "versions", str(version)), name)
    if not p: return {"ok": False, "line": "%s has no version %s." % (name, version)}
    s = importlib.util.spec_from_file_location("rec_%s_v%s" % (name.replace("-", "_"), version), p); m = importlib.util.module_from_spec(s)
    s.loader.exec_module(m)
    a = next(v for k, v in vars(m).items() if k.endswith("Agent") and k != "BasicAgent" and isinstance(v, type))()
    r = a.perform(**ask); return json.loads(r) if isinstance(r, str) else r

def _parse(text):
    m = re.fullmatch(r"\s*([a-z][a-z0-9-]*)\s*(?:@?v(\d+)|(\d+))?\s*", (text or "").lower())
    return (m.group(1), int(m.group(2) or m.group(3) or 1)) if m else (None, None)

class RecordAgent(BasicAgent):
    def __init__(self):
        self.name = "record"
        self.metadata = {"name": self.name,
            "description": "The record of everything your controllers did and learned. today says what ran and what was learned today; "
                           "replay shows one version, like 'tidy v1' or 'kaleidoscope v1'; versions lists them; call runs an old version; "
                           "export saves the whole record to one file.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["today", "replay", "versions", "call", "export"]},
                "text": {"type": "string", "description": "replay, versions, call, export: a name and version in one line, like 'tidy v1'."},
                "name": {"type": "string", "description": "or the controller's name alone"}, "version": {"type": "integer"},
                "ask": {"type": "object", "description": "call: what to ask the old version."}}, "required": []}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="today", text="", ask=None, **kw):
        if not text:   # a mind may name the parts instead of one line: name or controller, and version
            n = kw.get("name") or kw.get("controller") or ""; v = str(kw.get("version") or kw.get("v") or "").lstrip("v")
            text = ("%s v%s" % (n, v) if v else n).strip()
        if action == "today" and text and _parse(text)[0]: action = "replay"   # "kaleidoscope v1" alone means replay it
        if action == "today":
            day = kw.get("day") or time.strftime("%Y-%m-%d"); runs, learned = [], []
            for n in names():
                for f in frames(n):
                    if not str(f.get("at", f.get("made", ""))).startswith(day): continue
                    (learned if f.get("kind") in LESSONS else runs).append(dict(f, controller=n))
            what = [f.get("job") or f.get("wish") or f.get("line") or f["controller"] for f in learned if f.get("kind") != "born"]
            line = "Today %d jobs ran. I learned %d new things%s" % (len(runs), len(what), (": " + "; ".join(what[:3]) + ".") if what else ".")
            return {"ok": True, "runs": runs[-50:], "learned": learned[-50:], "line": line}
        name, v = _parse(text)
        if not name or name not in names(): return {"ok": False, "line": "Tell me which controller, like tidy v1.", "known": names()}
        if action == "versions":
            vs = versions(name)
            return {"ok": True, "versions": vs, "line": "%s has %d versions kept." % (name, len(vs)) if vs else "%s has only its first version." % name}
        if action == "call": return call(name, v, **(ask or {}))
        if action == "replay":
            vd = os.path.join(home(), name, "versions", str(v))
            if os.path.isdir(vd):
                note = {}
                try: note = json.load(open(os.path.join(vd, "note.json"), encoding="utf-8"))
                except (OSError, ValueError): pass
                return {"ok": True, "name": name, "version": v, "note": note, "agent": _agent_in(vd, name),
                        "line": "Here is %s version %d. %s" % (name, v, note.get("why", "It is kept as it was."))}
            ctl = [f for f in frames(name) if f.get("kind") == "controller" and f.get("version") == v]
            if ctl:
                return {"ok": True, "name": name, "version": v, "frame": ctl[0],
                        "line": "Here is %s version %d, as it was first written." % (name, v)}
            run = os.path.join(home(), name, str(v), "index.html")
            if os.path.isfile(run): return {"ok": True, "name": name, "run": v, "page": run, "line": "Here is %s run %d." % (name, v)}
            return {"ok": False, "line": "%s has no version %d." % (name, v)}
        if action == "export":
            out = os.path.join(os.path.expanduser("~"), ".openrappter", "exports"); os.makedirs(out, exist_ok=True)
            p = os.path.join(out, "%s-%s.jsonl" % (name, time.strftime("%Y%m%d-%H%M%S")))
            with open(p, "w", encoding="utf-8") as f:
                for fr in frames(name): f.write(json.dumps({"frame": fr}) + "\n")
                for vv in versions(name):
                    a = _agent_in(os.path.join(home(), name, "versions", str(vv)), name)
                    if a: f.write(json.dumps({"version": vv, "agent": open(a, encoding="utf-8").read()}) + "\n")
            return {"ok": True, "file": p, "line": "I saved the whole record of %s to one file." % name}
        return {"ok": False, "line": "Ask me what I did today, or to replay a version."}
