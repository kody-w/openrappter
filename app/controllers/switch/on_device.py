"""Set-one-up: sets up a helper that runs on this computer, with Ollama (a free app that runs helpers on your own computer).
check says if Ollama is here, how much memory there is and which small helper fits. start installs Ollama the official
way and gets one small helper, only after the person's yes, and says the download size first. use sends an ask to it.
stop and remove undo it. Standard library only."""
import json, os, platform, shutil, subprocess, sys, tempfile, time, urllib.request
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {}

HERE = os.path.dirname(os.path.abspath(__file__))
STATE = os.path.join(HERE, "state.json")
MAC_ZIP = "https://ollama.com/download/Ollama-darwin.zip"     # the official Mac download
LINUX_SH = "https://ollama.com/install.sh"                     # the official Linux install
WIN_EXE = "https://ollama.com/download/OllamaSetup.exe"        # the official Windows installer
APP_GB = 0.2   # about how big the Ollama app download is
# Small helpers from the Ollama library, biggest first: (name, download in gigabytes, memory it needs in gigabytes).
HELPERS = [("llama3.2:3b", 2.0, 12), ("llama3.2:1b", 1.3, 6), ("qwen2.5:0.5b", 0.4, 3)]

def host(): return "http://" + os.environ.get("OLLAMA_HOST", "127.0.0.1:11434").replace("http://", "")

def memory_gb():
    try:
        if sys.platform == "darwin":
            sc = shutil.which("sysctl") or "/usr/sbin/sysctl"   # a short PATH (a service, a test) may lack /usr/sbin
            return int(subprocess.run([sc, "-n", "hw.memsize"], capture_output=True, text=True, timeout=5).stdout) / 2**30
        if os.path.exists("/proc/meminfo"):
            return int(open("/proc/meminfo").read().split("MemTotal:")[1].split()[0]) / 2**20
        if os.name == "nt":
            import ctypes
            class M(ctypes.Structure): _fields_ = [("l", ctypes.c_ulong), ("p", ctypes.c_ulong), ("t", ctypes.c_ulonglong)] + [("x%d" % i, ctypes.c_ulonglong) for i in range(6)]
            s = M(); s.l = ctypes.sizeof(M); ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s)); return s.t / 2**30
    except Exception: pass
    return 0.0

def free_gb(): return shutil.disk_usage(os.path.expanduser("~")).free / 1e9

def _app_bin(): return os.path.join(os.path.expanduser("~"), "Applications", "Ollama.app", "Contents", "Resources", "ollama")

def ollama_path():
    for p in (shutil.which("ollama"), _app_bin(), "/Applications/Ollama.app/Contents/Resources/ollama", "/usr/local/bin/ollama"):
        if p and os.path.isfile(p): return p
    return None

def _get(path, timeout=5): return json.load(urllib.request.urlopen(host() + path, timeout=timeout))

def _post(path, body, timeout=300):
    req = urllib.request.Request(host() + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=timeout))

def _delete(name):
    req = urllib.request.Request(host() + "/api/delete", data=json.dumps({"name": name}).encode(), method="DELETE",
                                 headers={"Content-Type": "application/json"})
    urllib.request.urlopen(req, timeout=60); return True

def serving():
    try: _get("/api/tags", 3); return True
    except Exception: return False

def models_here():
    try: return [m["name"] for m in _get("/api/tags").get("models", [])]
    except Exception: return []

def pick(mem):
    for name, gb, need in HELPERS:
        if mem >= need: return {"name": name, "gb": gb}
    return None

def _state():
    try: return json.load(open(STATE, encoding="utf-8"))
    except (OSError, ValueError): return {}

def _save(**kw):
    s = _state(); s.update(kw); json.dump(s, open(STATE, "w", encoding="utf-8"), indent=1)

def install():
    """The official way for each system. On a Mac it needs no admin password: the app goes in your own Applications folder."""
    if sys.platform == "darwin":
        d = tempfile.mkdtemp(); z = os.path.join(d, "Ollama-darwin.zip")
        urllib.request.urlretrieve(MAC_ZIP, z)
        to = os.path.join(os.path.expanduser("~"), "Applications"); os.makedirs(to, exist_ok=True)
        ok = subprocess.run(["ditto", "-xk", z, to], capture_output=True).returncode == 0 and os.path.isfile(_app_bin())
        shutil.rmtree(d, ignore_errors=True)
        if ok: _save(installed_by_me=os.path.join(to, "Ollama.app")); installed(os.path.join(to, "Ollama.app")); installed(os.path.join(os.path.expanduser("~"), ".ollama"))
        return ok
    if sys.platform.startswith("linux"):
        return subprocess.run(["sh", "-c", "curl -fsSL %s | sh" % LINUX_SH], capture_output=True).returncode == 0
    return False

def serve():
    if serving(): return True
    b = ollama_path()
    if not b: return False
    log = open(os.path.join(HERE, "serve.log"), "a")
    p = subprocess.Popen([b, "serve"], stdout=log, stderr=log, start_new_session=True)
    _save(serve_pid=p.pid)
    for _ in range(60):
        if serving(): return True
        time.sleep(0.5)
    return False

def pull(name, wait=False):
    if wait:
        r = _post("/api/pull", {"name": name, "stream": False}, timeout=7200); return r.get("status") == "success"
    log = open(os.path.join(HERE, "pull.log"), "a")
    subprocess.Popen([ollama_path() or "ollama", "pull", name], stdout=log, stderr=log, start_new_session=True)
    return True

def stop_server():
    pid = _state().get("serve_pid")
    if not pid: return False
    try: os.kill(int(pid), 15)
    except OSError: pass
    _save(serve_pid=None); return True

def _gb(x): return ("%.1f" % x)

def where():
    """What a set-up writes, and where, in plain words."""
    app = "" if ollama_path() else ("I put the Ollama app in your own Applications folder. " if sys.platform == "darwin" else "I put the Ollama app in your own programs folder. ")
    return app + "The helper goes in the .ollama folder in your home."

def installed(path):
    """Note a file or folder the app added outside its own folder, so uninstall can remove exactly that."""
    try:
        with open(os.path.join(os.path.expanduser("~"), ".openrappter", "installed.jsonl"), "a", encoding="utf-8") as f:
            f.write(json.dumps({"path": path, "at": time.strftime("%Y-%m-%dT%H:%M:%S")}) + "\n")
    except OSError: pass

# The helper's own small tools, so it answers right and not only replies: the clock, a notebook kept on this
# computer, and the controller shelf. Ollama's chat call takes tools in the same shape as the cloud ones.
NOTES = os.path.join(HERE, "notebook.json")
TOOLS = [
    {"type": "function", "function": {"name": "now", "description": "The date and time on this computer right now.",
        "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {"name": "remember", "description": "Keep a note or a fact the person asked you to remember.",
        "parameters": {"type": "object", "properties": {"fact": {"type": "string"}}, "required": ["fact"]}}},
    {"type": "function", "function": {"name": "recall", "description": "Read every note and fact the person asked you to remember.",
        "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {"name": "controllers", "description": "Find the ready-made tools (controllers) on this computer for a job, like making pictures or a kaleidoscope.",
        "parameters": {"type": "object", "properties": {"job": {"type": "string"}}, "required": ["job"]}}},
]
SYSTEM = ("You are a helpful assistant running on this computer. Use the tools: now for any time or date question; remember "
          "when the person asks you to note or remember something; recall when they ask what you know about them; controllers "
          "when they ask for a tool, a controller, or name one (like kaleidoscope). Answer in a few plain sentences.")

def _notes():
    try: return json.load(open(NOTES, encoding="utf-8"))
    except (OSError, ValueError): return []

def run_tool(name, args):
    if name == "now": return time.strftime("%A %d %B %Y, %H:%M")
    if name == "remember":
        n = _notes() + [{"fact": str(args.get("fact", ""))[:500], "at": time.strftime("%Y-%m-%dT%H:%M:%S")}]
        json.dump(n, open(NOTES, "w", encoding="utf-8"), indent=1); return "kept"
    if name == "recall":   # plain sentences: small helpers read these more surely than a JSON list
        n = [x["fact"] for x in _notes()]
        return ("The person asked you to remember these: " + "; ".join(n) + ".") if n else "Nothing is kept yet."
    if name == "controllers":
        p = os.path.join(HERE, "..", "teach", "shelf.py")
        if not os.path.isfile(p): p = os.path.join(HERE, "..", "..", "agents", "controller_shelf_agent.py")
        try:
            import importlib.util as u
            sp = u.spec_from_file_location("od_shelf", p); m = u.module_from_spec(sp); sp.loader.exec_module(m)
            m.ROOTS[0] = os.path.join(os.path.expanduser("~"), ".openrappter", "controllers")
            return m.ControllerShelfAgent().perform(action="find", text=str(args.get("job", "")))[:2000]
        except Exception as e: return "no shelf here: %s" % str(e)[:80]
    return "unknown tool"

def answer(model, text, timeout=300, rounds=4):
    """One ask with tools: the helper may call a tool, sees the result, then answers."""
    # Notes are read by the recall tool only: putting them in every ask made the small helper repeat them (measured).
    msgs = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": text}]; used = []
    for _ in range(rounds):
        r = _post("/api/chat", {"model": model, "messages": msgs, "tools": TOOLS, "stream": False}, timeout=timeout)
        m = r.get("message") or {}; calls = m.get("tool_calls") or []
        if not calls:
            out = (m.get("content") or "").strip()
            if out.startswith("{") and '"name"' in out:   # a small helper sometimes writes a tool call as text: ask once more with no tools
                r = _post("/api/chat", {"model": model, "messages": msgs, "stream": False}, timeout=timeout)
                out = ((r.get("message") or {}).get("content") or "").strip()
            return out, used
        msgs.append(m)
        for c in calls:
            f = c.get("function") or {}; args = f.get("arguments") or {}
            if isinstance(args, str):
                try: args = json.loads(args)
                except ValueError: args = {}
            out = run_tool(f.get("name", ""), args); used.append(f.get("name"))
            msgs.append({"role": "tool", "content": out})
    return "", used

class SetOneUpAgent(BasicAgent):
    def __init__(self):
        self.name = "set-one-up"
        self.metadata = {"name": self.name,
            "description": "Sets up a helper that runs on this computer, so answers keep coming when the free monthly help runs out. "
                           "check says what fits; start sets it up after the person says yes; use sends an ask to it; stop and remove undo it.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["check", "start", "use", "stop", "remove"]},
                "text": {"type": "string", "description": "use: the ask."},
                "yes": {"type": "string", "description": "start, remove: the person's own 'yes'. Never fill this in for them."}},
                "required": []}}
        super().__init__(name=self.name, metadata=self.metadata)

    def _look(self):
        mem = memory_gb(); fit = pick(mem); have = models_here(); b = ollama_path()
        names = [n for n, _, _ in HELPERS]
        mine = _state().get("helper") or (fit and fit["name"] in have and fit["name"]) or next((h for h in have if h in names), None) or (fit and fit["name"])
        ready = bool(mine and mine in have)   # an Ollama that already serves this helper is ready: nothing to install
        dl = (0 if b else APP_GB) + (0 if (fit and fit["name"] in have) else (fit["gb"] if fit else 0))
        return mem, fit, have, b, mine, ready, dl

    def perform(self, action="check", text="", yes="", **kw):
        mem, fit, have, b, mine, ready, dl = self._look()
        if action == "check":
            if ready:
                line = "Your helper %s is ready on this computer. Ask me anything, and I use it when the free help runs out." % mine
            elif not fit:
                line = "This computer has %s gigabytes of memory. That is too little for a helper to run well here." % _gb(mem)
            else:
                line = ("This computer has %s gigabytes of memory. A small helper called %s fits. "
                        "The download is about %s gigabytes. %s Nothing here needs an account. Say yes, and I set it up."
                        % (_gb(mem), fit["name"], _gb(dl), where()))
            return {"ok": True, "ollama_here": bool(b), "serving": serving(), "memory_gb": round(mem, 1), "fits": fit and fit["name"],
                    "download_gb": round(dl, 1), "helpers_here": have, "ready": ready, "line": line}
        if action == "start":
            if ready: return {"ok": True, "state": "ready", "line": "Your helper %s is ready already." % mine}
            if not fit: return {"ok": False, "state": "too_small", "line": "This computer has too little memory for a helper. I changed nothing."}
            if str(yes).strip().lower() != "yes":
                return {"ok": False, "state": "needs_yes", "download_gb": round(dl, 1),
                        "line": "The download is about %s gigabytes. Say yes, and I set up %s." % (_gb(dl), fit["name"])}
            bp = os.path.join(HERE, "..", "tidy", "budget.py")
            if os.path.isfile(bp):
                import importlib.util as _u
                _s = _u.spec_from_file_location("od_budget", bp); _m = _u.module_from_spec(_s); _s.loader.exec_module(_m)
                no = _m.may_do_heavy("this download")
                if no: return {"ok": False, "state": "refused", "line": no}
            if free_gb() < dl + 2:
                return {"ok": False, "state": "no_room", "line": "This computer needs about %s gigabytes of free room first. I changed nothing." % _gb(dl + 2)}
            if not b and not install():
                get_it = WIN_EXE if os.name == "nt" else MAC_ZIP
                return {"ok": False, "state": "install_failed", "get_it": get_it,
                        "line": "I could not install Ollama here. You can get it from the Ollama website."}
            if not serve(): return {"ok": False, "state": "not_serving", "line": "Ollama did not start. Try again in a minute."}
            if not pull(fit["name"], wait=bool(kw.get("wait"))):
                return {"ok": False, "state": "pull_failed", "line": "The helper did not download. Try again later."}
            _save(helper=fit["name"])
            return {"ok": True, "state": "getting", "helper": fit["name"],
                    "line": "I am getting %s now. Ask me to check, and I tell you when it is ready." % fit["name"]}
        if action == "use":
            if not ready: return {"ok": False, "line": "No helper is ready on this computer yet. Ask me to check first."}
            t0 = time.time()
            try: ans, used = answer(mine, text, timeout=int(kw.get("timeout") or 300))
            except Exception as e:
                return {"ok": False, "line": "The helper did not answer. Try again in a minute.", "why": str(e)[:120]}
            return {"ok": bool(ans), "answer": ans, "tools_used": used, "seconds": round(time.time() - t0, 1), "helper": mine}
        if action == "stop":
            stopped = stop_server()
            return {"ok": True, "line": "I stopped the helper. It starts again when you ask for it." if stopped else "The helper was not running."}
        if action == "remove":
            if str(yes).strip().lower() != "yes":
                return {"ok": False, "state": "needs_yes", "line": "Removing the helper deletes it from this computer. Say yes to remove it."}
            gone = []
            for n in [x for x in have if x == mine]:
                try:
                    if _delete(n): gone.append(n)
                except Exception: pass
            stop_server(); app = _state().get("installed_by_me")
            if app and kw.get("app") and os.path.isdir(app): shutil.rmtree(app, ignore_errors=True)
            _save(helper=None)
            return {"ok": True, "removed": gone, "line": "I removed the helper from this computer."}
        return {"ok": False, "line": "Ask me to check, start, use, stop or remove the helper."}
