"""Switch: picks which assistant answers (Copilot, Claude, or a helper on this computer), and falls back on its own when
the free monthly help runs out. On the Free plan it never switches between Copilot's own helpers; it only falls back to
the helper on this computer. Part: on_device.py (sets up that helper with Ollama). Standard library only."""
import importlib.util, json, os, shutil, subprocess, sys, time, urllib.request
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {}

HERE = os.path.dirname(os.path.abspath(__file__))
CHOICE = os.path.join(HERE, "choice.json")
NAMES = {"copilot": "Copilot", "claude": "Claude", "on-device": "the helper on this computer"}
OUT_WORDS = ("rate limit", "quota", "exceeded", "429", "used all your free")

def part(name):
    s = importlib.util.spec_from_file_location("switch_" + name.replace("-", "_"), os.path.join(HERE, name + ".py"))
    m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m

def _usage():
    """Percent used and plan, from the tidy controller's usage part when it is here."""
    p = os.path.join(HERE, "..", "tidy", "usage_left.py")
    if not os.path.isfile(p): return None, ""
    try:
        s = importlib.util.spec_from_file_location("switch_usage", p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
        d = m.fetch_github(); return float((d.get("chat") or {}).get("percent_used") or 0), str(d.get("plan") or "")
    except Exception: return None, ""

def inside_mind():
    """True when this runs inside a mind's own process: then that mind is Copilot, and asking it again would loop."""
    return bool(os.environ.get("PORT")) and os.path.basename(sys.argv[0] if sys.argv else "") == "brainstem.py"

def _mind():
    for url in [os.environ.get("OPENRAPPTER_MIND", ""), "http://127.0.0.1:%s" % os.environ.get("OPENRAPPTER_OWN_PORT", "18790")]:
        if not url: continue
        try: urllib.request.urlopen(url.rstrip("/") + "/health", timeout=3); return url.rstrip("/")
        except Exception: continue
    return None

def chosen():
    try: return json.load(open(CHOICE, encoding="utf-8")).get("assistant") or "copilot"
    except (OSError, ValueError): return "copilot"

def here():
    od = part("on_device")
    return {"copilot": inside_mind() or bool(_mind()), "claude": bool(shutil.which("claude")), "on-device": bool(od.ollama_path() and od.serving())}

def ask_copilot(text):
    m = _mind()
    if not m: return None
    req = urllib.request.Request(m + "/chat", data=json.dumps({"user_input": text}).encode(), headers={"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=300)).get("response")

def ask_claude(text):
    c = shutil.which("claude")
    if not c: return None
    return subprocess.run([c, "-p", text], capture_output=True, text=True, timeout=300).stdout.strip() or None

def ask_on_device(text):
    r = part("on_device").SetOneUpAgent().perform("use", text=text)
    return r.get("answer") if r.get("ok") else None

ASK = {"copilot": ask_copilot, "claude": ask_claude, "on-device": ask_on_device}

class SwitchAgent(BasicAgent):
    def __init__(self):
        self.name = "switch"
        self.metadata = {"name": self.name,
            "description": "Picks who answers: Copilot, Claude, or a helper on this computer. which says who answers now; pick changes it; "
                           "setup and check set up the helper on this computer (Ollama) after the person says yes; ask sends an ask and falls back "
                           "to the helper on this computer when the free monthly help runs out.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["which", "pick", "check", "setup", "ask", "stop", "remove"]},
                "assistant": {"type": "string", "enum": list(NAMES)},
                "copilot_helper": {"type": "string", "description": "pick: one of Copilot's own helpers (paid plans only)."},
                "text": {"type": "string", "description": "ask: the ask."},
                "on_device": {"type": "boolean", "description": "ask: true sends it to the helper on this computer."},
                "yes": {"type": "string", "description": "setup, remove: the person's own 'yes'. Never fill this in for them."}},
                "required": []}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="which", assistant="", text="", yes="", **kw):
        od = part("on_device").SetOneUpAgent()
        if action == "which":
            h = here(); c = chosen()
            return {"ok": True, "assistant": c, "here": h, "line": "%s answers you now." % NAMES[c].capitalize()}
        if action == "pick":
            if kw.get("copilot_helper"):
                used, plan = _usage()
                if "free" in plan.lower():
                    return {"ok": False, "state": "free_plan", "line": "The Free plan picks Copilot's helper for you. I can switch you to the helper on this computer."}
            if assistant not in NAMES: return {"ok": False, "line": "Pick Copilot, Claude, or the helper on this computer."}
            if not here().get(assistant):
                return {"ok": False, "state": "not_here", "line": "%s is not set up on this computer yet." % NAMES[assistant].capitalize()}
            json.dump({"assistant": assistant, "at": time.strftime("%Y-%m-%dT%H:%M:%S")}, open(CHOICE, "w"), indent=1)
            return {"ok": True, "assistant": assistant, "line": "%s answers you from now on." % NAMES[assistant].capitalize()}
        if action in ("check", "setup", "stop", "remove"):
            return od.perform({"setup": "start"}.get(action, action), yes=yes, **kw)
        if action == "ask":
            first = chosen(); order = [first] + [x for x in ("on-device",) if x != first]
            used, plan = _usage() if first == "copilot" else (None, "")
            ran_out = used is not None and used >= 100
            if kw.get("on_device"): order = ["on-device"]
            elif ran_out: order = ["on-device"]
            elif first == "copilot" and inside_mind():
                return {"ok": True, "answered_by": "copilot", "answer": None, "line": "Copilot answers you in this chat. Ask me again here."}
            for who in order:
                try: ans = ASK[who](text)
                except Exception: ans = None
                if ans and not (who == "copilot" and any(w in ans.lower() for w in OUT_WORDS)):
                    fell = who != first and not kw.get("on_device")
                    why = ("Your free help ran out, so the helper on this computer answered. " if ran_out else
                           "%s did not answer, so the helper on this computer answered. " % NAMES[first].capitalize()) if fell else ""
                    return {"ok": True, "answered_by": who, "fell_back": fell, "answer": ans, "line": why + ans}
            return {"ok": False, "line": "Nobody could answer right now. Ask me to set up the helper on this computer."}
        return {"ok": False, "line": "Ask me who answers, or pick Copilot, Claude, or the helper on this computer."}
