"""ControllerShelf: OpenRappter's own tools come first; only when none of them can do the job does it reach for an
already built Brainstem controller on this Mac (buy from the warehouse before
building, simple is better). The controllers are never loaded into normal chats; this one tool finds one and runs it.
Like Linux loadable modules: a small always-on core, the rest loaded on need.
Built = a folder under ~/.openrappter/controllers (or the owner's controllers folder, or listed in ~/.openrappter/controllers.txt) with its *_agent.py,
tests.json and a non-empty proof/. OpenRappterProof is left out (it drives OpenRappter itself).
Every OpenRappter makes its controllers the same way: action 'new' builds the standard shape, registry.json in the
home lists every name (a name once used never changes meaning), 'resolve' turns "name", "name 3" or "name @v2" into
a folder, and 'shape_check' lists folders that lost part of the shape. Standard library only."""
import glob, importlib.util, json, os, re, sys, time
try:
    from agents.basic_agent import BasicAgent
except ImportError:   # outside a Brainstem (a test, a judge): a stand-in with the same shape
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {}

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/controller_shelf_agent",
    "version": "1.0.0",
    "display_name": "Controller Shelf",
    "description": "Find an already built controller on this computer when none of the built-in tools can do the job, and run it.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}
ROOTS = [os.path.join(os.path.expanduser("~"), ".openrappter", "controllers")]
EXTRA = os.path.join(os.path.expanduser("~"), ".openrappter", "controllers.txt")
SKIP = {"openrappter_proof_agent.py"}
LOOK_FIRST = {"find", "tidy", "record", "switch"}   # built-ins whose first action only looks

def _built():
    dirs = [os.path.join(r, d) for r in ROOTS if os.path.isdir(r) for d in sorted(os.listdir(r))]
    try: dirs += [os.path.expanduser(l.strip()) for l in open(EXTRA, encoding="utf-8") if l.strip() and not l.startswith("#")]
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
        if isinstance(v, type) and v.__module__ == m.__name__ and v.__name__.endswith("Agent") and callable(getattr(v, "perform", None)):
            return v()
    return None

# The standard shape: every controller, every OpenRappter. proof/ holds at least one self-check.
SHAPE = ["controller.json", "chain.jsonl", "index.html", "tests.json", "proof"]
NAME = re.compile(r"[a-z][a-z0-9-]{1,39}")

def _home(): return ROOTS[0]
def _reg_path(): return os.path.join(_home(), "registry.json")

def _registry():
    try:
        r = json.load(open(_reg_path(), encoding="utf-8"))
        if isinstance(r.get("controllers"), dict): return r
    except (OSError, ValueError, AttributeError):
        pass
    return {"schema": "rapp-controllers/1", "controllers": {}}

def _save(r):
    os.makedirs(_home(), exist_ok=True)
    tmp = _reg_path() + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f: json.dump(r, f, indent=1, sort_keys=True)
    os.replace(tmp, _reg_path())

def _agent_file(name): return name.replace("-", "_") + "_agent.py"

def _new(name, line):
    """Make a controller the one standard way. Never overwrites: a used name is refused."""
    name, line = (name or "").strip(), (line or "").strip()
    if not NAME.fullmatch(name) or not line:
        return {"ok": False, "why": "give a name (one plain lowercase word, dashes allowed) and one line saying what it does"}
    r = _registry(); root = os.path.join(_home(), name)
    if name in r["controllers"] or os.path.exists(root):
        return {"ok": False, "why": "%s is already used; a name never changes meaning, so pick another" % name}
    cls = "".join(p.title() for p in name.split("-")) + "Agent"
    os.makedirs(os.path.join(root, "proof"))
    w = lambda f, t: open(os.path.join(root, f), "w", encoding="utf-8").write(t)
    w("controller.json", json.dumps({"name": name, "line": line, "status": "staging", "public": False}, indent=1) + "\n")
    w(_agent_file(name), (
        "try:\n    from agents.basic_agent import BasicAgent\nexcept ImportError:\n"
        "    class BasicAgent:\n        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {}\n\n\n"
        "class %s(BasicAgent):\n    def __init__(self):\n        self.name = %r\n"
        "        self.metadata = {\"name\": self.name, \"description\": %r,\n"
        "                         \"parameters\": {\"type\": \"object\", \"properties\": {}, \"required\": []}}\n"
        "        super().__init__(name=self.name, metadata=self.metadata)\n\n"
        "    def perform(self, **kw):\n        return {\"ok\": True, \"line\": %r}\n") % (cls, name, line, line))
    now = time.strftime("%Y-%m-%dT%H:%M:%S")
    w("chain.jsonl", json.dumps({"kind": "born", "at": now, "name": name, "line": line}) + "\n")
    w("index.html", "<!doctype html><meta charset=utf-8><title>%s</title><h1>%s</h1><p>%s</p>\n" % (name, name, line))
    w("tests.json", json.dumps([{"ask": {}, "expect": {"ok": True}}], indent=1) + "\n")
    try:
        a = _load(os.path.join(root, _agent_file(name))); got = a.perform()
        passed = isinstance(got, dict) and got.get("ok") is True
    except Exception as e:
        got, passed = repr(e)[:200], False
    w(os.path.join("proof", "self-check.json"), json.dumps({"at": now, "passed": passed, "got": got}, indent=1) + "\n")
    r["controllers"][name] = {"line": line, "status": "staging", "public": False, "alias_of": None}
    _save(r)
    return {"ok": True, "made": name, "path": root, "shape": SHAPE + [_agent_file(name)], "self_check": passed}

def _resolve(text):
    """Like an address bar: "name" is its folder, "name 3" its run 3, "name @v2" version 2 in its chain."""
    m = re.fullmatch(r"\s*([a-z][a-z0-9-]*)\s*(?:(\d+)|@v(\d+))?\s*", (text or "").lower())
    r = _registry(); known = sorted(r["controllers"])
    if not m or m.group(1) not in r["controllers"]:
        return {"ok": False, "why": "no controller named %r" % (text,), "known": known}
    n, run, ver = m.group(1), m.group(2), m.group(3)
    entry = r["controllers"][n]
    if entry.get("alias_of"):
        out = _resolve(re.sub(r"^\s*" + re.escape(n), entry["alias_of"], text.lower(), count=1))
        return dict(out, note="%s is now %s" % (n, entry["alias_of"]))
    root = os.path.join(_home(), n)
    if run:
        p = os.path.join(root, str(int(run)))
        if not os.path.isdir(p):
            have = sorted(int(d) for d in os.listdir(root) if d.isdigit()) if os.path.isdir(root) else []
            return {"ok": False, "why": "%s has no run %s yet" % (n, run), "runs": have}
        return {"ok": True, "name": n, "run": int(run), "path": p, "page": os.path.join(p, "index.html")}
    if ver:
        return {"ok": True, "name": n, "version": int(ver), "chain": os.path.join(root, "chain.jsonl")}
    return {"ok": True, "name": n, "path": root, "page": os.path.join(root, "index.html")}

def _shape_check():
    """The drift check: every folder the registry knows, and every folder with a controller.json, has the whole shape."""
    home = _home(); r = _registry(); missing = {}
    names = set(r["controllers"]) | {d for d in (os.listdir(home) if os.path.isdir(home) else [])
                                     if os.path.isfile(os.path.join(home, d, "controller.json"))}
    for n in sorted(names):
        p = os.path.join(home, n)
        if r["controllers"].get(n, {}).get("alias_of") or not os.path.isdir(p): continue
        miss = [f for f in SHAPE if not os.path.exists(os.path.join(p, f))]
        if "proof" not in miss and not os.listdir(os.path.join(p, "proof")): miss.append("proof (empty)")
        if not os.path.isfile(os.path.join(p, _agent_file(n))): miss.append(_agent_file(n))
        if miss: missing[n] = miss
    return {"ok": True, "same_shape": not missing, "missing": missing, "checked": len(names)}

def _teach():
    """The teach controller, when this home has it: the one way a job is learned from the person's words."""
    p = os.path.join(_home(), "teach", "teach_agent.py")
    if not os.path.isfile(p): return None
    try: return _load(p)
    except Exception: return None

class ControllerShelfAgent(BasicAgent):
    def __init__(self):
        self.name = "ControllerShelf"
        self.metadata = {"name": self.name,
            "description": "Ready-made tools on this Mac for jobs none of your other tools can do. To learn a new job from the person, use the teach tool through use, never new (whatever controllers the owner has "
                           "built on this Mac: music, pictures, films, reports and more). Use ONLY when no other tool fits. First call action 'find' with the job in "
                           "plain words; it lists matching tools and the inputs each takes. Then call action 'use' with the "
                           "tool's name and its inputs.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["find", "use", "teach", "adapt", "keep", "undo", "new", "resolve", "shape_check"],
                           "description": "teach: the person wants a new job learned (\"teach me\", \"every Friday...\"): pass their words in text, and yes only when they said yes. "
                                          "adapt: fit an existing controller (name, like tidy) to the person's wish (text), e.g. 'I am a photographer'; yes only after they said yes to the checks. "
                                          "keep: keep the adapted way of a controller (name) after the person says yes. "
                                          "undo: put a controller (name) back the way it came. new: builders only, makes an empty controller."},
                "yes": {"type": "string", "description": "teach, adapt, keep: set to 'yes' when the person's own latest message says yes (\"yes\", \"I say yes\", \"keep it\"). Leave it empty if they did not say it."},
                "name": {"type": "string", "description": "new: one plain lowercase word for the new controller. new makes an empty one for builders; when the person asks you to learn, teach or remember a job, use the tool named teach instead (action learn)."},
                "line": {"type": "string", "description": "new: one line saying what it does."},
                "text": {"type": "string", "description": "resolve: a name, 'name 3' for run 3, or 'name @v2'. find: the job."},
                "job": {"type": "string", "description": "find: the job in plain words."},
                "tool": {"type": "string", "description": "use: the tool's name from find."},
                "inputs": {"type": "object", "description": "use: the tool's own inputs, as find listed them."}},
                "required": ["action"]}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="find", job="", tool="", inputs=None, name="", line="", text="", **kw):
        if action in ("teach", "adapt", "keep", "undo"):
            t = _teach()
            if not t: return json.dumps({"ok": False, "why": "the teach controller is not on this computer"})
            y = kw.get("yes", "")
            if action == "teach": r = t.perform("learn", source=text or job or line, yes=y)
            elif action == "adapt": r = t.perform("adapt", controller=name or "tidy", wish=text or job or line, yes=y)
            elif action == "keep": r = t.perform("keep", controller=name or "tidy", yes=y)
            else: r = t.perform("undo", controller=name or text or "tidy")
            return json.dumps(r)
        if action == "new": return json.dumps(_new(name, line))
        if action == "resolve": return json.dumps(_resolve(text or name))
        if action == "shape_check": return json.dumps(_shape_check())
        job = job or text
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
        def score(t): return len(words & set(re.findall(r"[a-z]{3,}", (t.name + " " + getattr(t, "metadata", {}).get("description", "")).lower())))
        ranked = sorted(tools, key=score, reverse=True)
        pick = [t for t in ranked if score(t) > 0][:3] or ranked
        out = {"next": "Pick the tool that fits and call action 'use' with its name and inputs now; do not stop at this list.",
               "tools": [{"name": t.name, "does": getattr(t, "metadata", {}).get("description", "")[:300],
                          "inputs": getattr(t, "metadata", {}).get("parameters", {}).get("properties", {})} for t in pick]}
        # A built-in named in the ask answers at once with its look-only first action (never one that changes anything).
        named = [t for t in pick if t.name in LOOK_FIRST and t.name in words] or \
                [t for t in pick[:1] if t.name in LOOK_FIRST and score(t) >= 3]
        if named:
            try:
                r = named[0].perform(); out["ran"] = {"tool": named[0].name, "result": json.loads(r) if isinstance(r, str) else r}
            except Exception as e:
                out["ran"] = {"tool": named[0].name, "error": repr(e)[:200]}
        return json.dumps(out)
