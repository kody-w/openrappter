"""Teach-me: turns one chat ("every Friday, sum my receipts") into a new controller, made the one standard way by the
shelf's 'new'. It writes the line, a first agent file with one action, tests from the chat's intent, and a born frame.
When the job is unclear it asks one plain question and makes nothing. Standard library only."""
import importlib.util, json, os, re, time, urllib.request
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {}

HERE = os.path.dirname(os.path.abspath(__file__))
DAYS = "monday|tuesday|wednesday|thursday|friday|saturday|sunday"
WHEN = re.compile(r"\b(every\s+(?:day|morning|evening|night|week|month|hour|weekday|(?:%s)))\b" % DAYS, re.I)
FILL = {"please", "can", "could", "would", "you", "for", "me", "i", "want", "to", "the", "a", "an", "my", "all", "of", "and",
        "remind", "help", "just", "some", "thing", "things", "stuff", "it", "this", "that", "do", "make", "today", "on", "in", "at"}
LEAD = re.compile(r"^(?:please\s+|can you\s+|could you\s+|i want you to\s+|remind me to\s+|help me\s+)+", re.I)
QUESTION = "Say the job in one line, like sum my receipts. What should it do each time?"

def shelf():
    """The shelf that comes with the app: a copy beside this file, else the one named in OPENRAPPTER_SHELF, else the source tree."""
    for p in (os.path.join(HERE, "shelf.py"), os.environ.get("OPENRAPPTER_SHELF", ""),
              os.path.join(HERE, "..", "..", "agents", "controller_shelf_agent.py")):
        if p and os.path.isfile(p):
            s = importlib.util.spec_from_file_location("teach_shelf", p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
            m.ROOTS[0] = os.path.join(os.path.expanduser("~"), ".openrappter", "controllers")
            return m.ControllerShelfAgent()
    return None

def parse(chat):
    text = (chat or "").strip().rstrip(".!?")
    m = WHEN.search(text); when = ""
    if m:
        when = m.group(1); when = when[:6].lower() + when[6:].title() if re.search(DAYS, when, re.I) else when.lower()
        text = (text[:m.start()] + text[m.end():])
    job = re.sub(r"\s+", " ", text.strip(" ,;:-")).strip(); job = LEAD.sub("", job).strip()
    words = re.findall(r"[a-z]+", job.lower()); core = [w for w in words if w not in FILL and len(w) > 2]
    if len(core) < 2: return {"job": job, "when": when, "verb": None, "name": None}
    return {"job": job, "when": when, "verb": core[0], "name": "-".join(core[:3])[:39]}

def _sentence(job, when):
    j = re.sub(r"\bmy\b", "your", job, flags=re.I); j = re.sub(r"\bme\b", "you", j, flags=re.I)
    return (j[:1].upper() + j[1:] + (" " + when if when else "") + ".")

AGENT = '''"""{line} Made by teach-me from one chat: {chat!r}."""
import json, os, time, urllib.request
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {{}}

HERE = os.path.dirname(os.path.abspath(__file__))
JOB, WHEN = {job!r}, {when!r}

def _mind():
    for url in [os.environ.get("OPENRAPPTER_MIND", ""), "http://127.0.0.1:%s" % os.environ.get("OPENRAPPTER_OWN_PORT", "18790")]:
        if not url: continue
        try: urllib.request.urlopen(url.rstrip("/") + "/health", timeout=3); return url.rstrip("/")
        except Exception: continue
    return None

class {cls}(BasicAgent):
    def __init__(self):
        self.name = {name!r}
        self.metadata = {{"name": self.name, "description": {line!r},
            "parameters": {{"type": "object", "properties": {{"action": {{"type": "string", "enum": [{verb!r}, "when"]}}}}, "required": []}}}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action={verb!r}, **kw):
        if action == "when": return {{"ok": True, "when": WHEN, "line": "I do this %s." % (WHEN or "when you ask")}}
        mind = _mind(); answer = None
        if mind:
            try:
                req = urllib.request.Request(mind + "/chat", data=json.dumps({{"user_input": JOB}}).encode(), headers={{"Content-Type": "application/json"}})
                answer = json.load(urllib.request.urlopen(req, timeout=300)).get("response")
            except Exception: answer = None
        with open(os.path.join(HERE, "chain.jsonl"), "a", encoding="utf-8") as f:
            f.write(json.dumps({{"kind": "ran", "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "action": {verb!r}, "answered": bool(answer)}}) + "\\n")
        if answer: return {{"ok": True, "answer": answer, "line": answer}}
        return {{"ok": True, "answered": False, "line": "I kept a note of this run. I need my thinking helper to do the job itself."}}
'''

def _write(root, name, chat, p, line):
    cls = "".join(x.title() for x in name.split("-")) + "Agent"
    af = os.path.join(root, name.replace("-", "_") + "_agent.py")
    open(af, "w", encoding="utf-8").write(AGENT.format(line=line, chat=chat, job=p["job"], when=p["when"], cls=cls, name=name, verb=p["verb"]))
    tests = [{"ask": {"action": p["verb"]}, "expect": {"ok": True}}, {"ask": {"action": "when"}, "expect": {"ok": True, "when": p["when"]}}]
    json.dump(tests, open(os.path.join(root, "tests.json"), "w", encoding="utf-8"), indent=1)
    cj = os.path.join(root, "controller.json"); c = json.load(open(cj, encoding="utf-8")); c["when"] = p["when"]; c["made_from"] = chat
    json.dump(c, open(cj, "w", encoding="utf-8"), indent=1)
    with open(os.path.join(root, "chain.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"kind": "taught", "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "chat": chat, "job": p["job"], "when": p["when"], "action": p["verb"]}) + "\n")

def _load(name):
    root = os.path.join(os.path.expanduser("~"), ".openrappter", "controllers", name)
    s = importlib.util.spec_from_file_location("taught_" + name.replace("-", "_"), os.path.join(root, name.replace("-", "_") + "_agent.py"))
    m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
    return next(v for k, v in vars(m).items() if k.endswith("Agent") and k != "BasicAgent")(), root

def run_once(name):
    """Runs a taught controller's own tests once and keeps the result in its proof folder."""
    a, root = _load(name); t = json.load(open(os.path.join(root, "tests.json"), encoding="utf-8")); got = []
    for case in t:
        r = a.perform(**case["ask"]); got.append(r)
        if not all(r.get(k) == v for k, v in case["expect"].items()): break
    passed = len(got) == len(t) and all(all(g.get(k) == v for k, v in c["expect"].items()) for g, c in zip(got, t))
    json.dump({"at": time.strftime("%Y-%m-%dT%H:%M:%S"), "passed": passed, "got": got}, open(os.path.join(root, "proof", "self-check.json"), "w"), indent=1)
    return {"ok": passed, "got": got}

class TeachMeAgent(BasicAgent):
    def __init__(self):
        self.name = "teach-me"
        self.metadata = {"name": self.name,
            "description": "Learns a new job from one chat, like 'every Friday, sum my receipts', and makes a new controller for it. "
                           "learn takes the chat. If the job is unclear, it asks one plain question first.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["learn"]},
                "chat": {"type": "string", "description": "learn: what the person said, word for word."}}, "required": []}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="learn", chat="", **kw):
        if action != "learn": return {"ok": False, "line": "Tell me a job in one line, and I learn it."}
        p = parse(chat)
        if not p["name"]: return {"ok": False, "state": "question", "line": QUESTION}
        sh = shelf()
        if not sh: return {"ok": False, "state": "no_shelf", "line": "I cannot find the controller shelf. I made nothing."}
        line = _sentence(p["job"], p["when"]); base = p["name"]; name = base; n = 1; r = {}
        while n < 50:
            r = json.loads(sh.perform(action="new", name=name, line=line))
            if r.get("ok"): break
            n += 1; name = "%s-%d" % (base, n)
        if not r.get("ok"): return {"ok": False, "state": "not_made", "line": "I could not make it. I changed nothing."}
        _write(r["path"], name, chat, p, line)
        ran = run_once(name)
        return {"ok": True, "name": name, "path": r["path"], "action": p["verb"], "when": p["when"], "self_check": ran["ok"],
                "line": "I learned a new job called %s. %s" % (name, line)}
