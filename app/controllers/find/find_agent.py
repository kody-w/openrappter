"""Find: finds every assistant, tool and account on this computer, takes each one in as a controller, and tells every
assistant it found about your controllers, so a job learned once works in all of them. It reads no secrets: it only
checks that a sign-in exists. It writes into another app's folder only with the person's yes. Standard library only."""
import glob, importlib.util, json, os, re, shutil, subprocess, sys, urllib.request
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {}

HERE = os.path.dirname(os.path.abspath(__file__))
H = lambda *p: os.path.join(os.path.expanduser("~"), *p)
# kind, name people know, controller name, a command on PATH, folders or apps that show it is here, how to ask it from a script
KNOWN = [
    ("assistant", "Copilot", "copilot", "copilot", [H(".openrappter", "kernel", "src", "rapp_brainstem", ".copilot_token"), H(".copilot"), H(".config", "github-copilot")], ["copilot", "-p"]),
    ("assistant", "Claude", "claude-code", "claude", [H(".claude")], ["claude", "-p"]),
    ("assistant", "Codex", "codex", "codex", [H(".codex")], ["codex", "exec"]),
    ("assistant", "Gemini", "gemini", "gemini", [H(".gemini")], ["gemini", "-p"]),
    ("assistant", "Ollama", "ollama", "ollama", ["/Applications/Ollama.app", H("Applications", "Ollama.app"), H(".ollama")], None),
    ("assistant", "ChatGPT", "chatgpt", None, ["/Applications/ChatGPT.app"], None),
    ("assistant", "Cursor", "cursor", "cursor", ["/Applications/Cursor.app"], None),
    ("tool", "VS Code", "vs-code", "code", ["/Applications/Visual Studio Code.app"], None),
    ("tool", "git", "git", "git", [], None),
    ("tool", "Docker", "docker", "docker", ["/Applications/Docker.app"], None),
    ("account", "GitHub", "github", "gh", [H(".config", "gh", "hosts.yml")], None),
]

def scan():
    out = []
    for kind, label, cname, cmd, paths, ask in KNOWN:
        how = [p for p in paths if os.path.exists(p)] + ([shutil.which(cmd)] if cmd and shutil.which(cmd) else [])
        if how: out.append({"kind": kind, "name": label, "controller": cname, "can_ask": bool(ask and cmd and shutil.which(cmd)), "ask": ask})
    return out

def _shelf():
    for p in (os.path.join(HERE, "..", "teach", "shelf.py"), os.environ.get("OPENRAPPTER_SHELF", ""), os.path.join(HERE, "..", "..", "agents", "controller_shelf_agent.py")):
        if p and os.path.isfile(p):
            s = importlib.util.spec_from_file_location("find_shelf", p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
            m.ROOTS[0] = H(".openrappter", "controllers"); return m, os.path.abspath(p)
    return None, None

AGENT = '''"""{line}"""
import json, shutil, subprocess
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {{}}

ASK = {ask!r}

class {cls}(BasicAgent):
    def __init__(self):
        self.name = {name!r}
        self.metadata = {{"name": self.name, "description": {line!r},
            "parameters": {{"type": "object", "properties": {{"action": {{"type": "string", "enum": ["here", "ask"]}}, "text": {{"type": "string"}}}}, "required": []}}}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="here", text="", **kw):
        found = bool(shutil.which(ASK[0])) if ASK else True
        if action == "here" or not ASK:
            return {{"ok": found, "line": "{label} is on this computer." if found else "{label} is not on this computer now."}}
        if not found: return {{"ok": False, "line": "{label} is not on this computer now."}}
        r = subprocess.run(ASK + [text], capture_output=True, text=True, timeout=300)
        return {{"ok": r.returncode == 0, "answer": r.stdout.strip(), "line": r.stdout.strip()[:400] or "{label} gave no answer."}}
'''

SKILL = """---
name: openrappter-controllers
description: The person's own OpenRappter controllers (jobs they taught once). Use when they ask for a job one of them does.
---
List them: python3 "{shelf}" is not run directly. Use this:

python3 -c "import importlib.util as u,json;s=u.spec_from_file_location('s','{shelf}');m=u.module_from_spec(s);s.loader.exec_module(m);print(m.ControllerShelfAgent().perform(action='find',text='JOB IN PLAIN WORDS'))"

Then run one with action='use', tool='NAME', inputs={{...}}. The list lives in {registry}.
"""

def take_in(found):
    m, _ = _shelf(); made = []
    if not m: return made
    sh = m.ControllerShelfAgent()
    for f in found:
        line = ("Asks %s on this computer." if f["can_ask"] else "Says if %s is on this computer.") % f["name"]
        r = json.loads(sh.perform(action="new", name=f["controller"], line=line))
        if not r.get("ok"): continue
        cls = "".join(p.title() for p in f["controller"].split("-")) + "Agent"
        ask = f["ask"] if f["can_ask"] else None
        open(os.path.join(r["path"], f["controller"].replace("-", "_") + "_agent.py"), "w", encoding="utf-8").write(
            AGENT.format(line=line, ask=ask, cls=cls, name=f["controller"], label=f["name"]))
        json.dump([{"ask": {"action": "here"}, "expect": {"ok": True}}], open(os.path.join(r["path"], "tests.json"), "w"), indent=1)
        made.append(f["controller"])
    return made

def register(found):
    """Tells each assistant where the controllers are. Today that is Claude (a skill file); others read the same registry."""
    _, shelf = _shelf(); done = []
    if not shelf: return done
    if any(f["controller"] == "claude-code" for f in found):
        d = H(".claude", "skills", "openrappter-controllers"); os.makedirs(d, exist_ok=True)
        open(os.path.join(d, "SKILL.md"), "w", encoding="utf-8").write(SKILL.format(shelf=shelf, registry=H(".openrappter", "controllers", "registry.json")))
        with open(H(".openrappter", "installed.jsonl"), "a", encoding="utf-8") as f: f.write(json.dumps({"path": d}) + "\n")   # uninstall removes it
        done.append("Claude")
    if any(f["controller"] == "copilot" for f in found): done.append("Copilot")   # this app's own mind: the shelf is already one of its tools
    return done

def signed_in():
    """Sign-ins already on this computer, by name only. Looks at each tool's own folder; never reads out or copies a token."""
    out = []
    try:   # GitHub CLI: hosts.yml names the user next to its token; only the user line is read
        for l in open(H(".config", "gh", "hosts.yml"), encoding="utf-8"):
            m = re.match(r"\s*user:\s*(\S+)", l)
            if m: out.append({"tool": "github", "name": m.group(1), "own_folder": H(".config", "gh")})
    except OSError: pass
    for cfg in [H(".claude.json")] + sorted(glob.glob(H(".claude-*", ".claude.json"))):   # Claude Code: one settings folder per account
        try:
            e = (json.load(open(cfg, encoding="utf-8")).get("oauthAccount") or {}).get("emailAddress")
            if e: out.append({"tool": "claude-code", "name": e, "own_folder": os.path.dirname(cfg) if cfg != H(".claude.json") else H(".claude")})
        except (OSError, ValueError): pass
    # Copilot sign-ins. This app's own comes first; the computer's global Brainstem is the fallback. The global one is
    # only pointed at: its token is read in place by a throwaway mind, never copied, printed, edited or restarted.
    own = H(".openrappter", "kernel")
    if os.path.isfile(os.path.join(own, "src", "rapp_brainstem", ".copilot_token")):
        out.append({"tool": "copilot", "name": "this-computer", "own_folder": own, "kernel_home": own, "rank": 1})
    g = H(".brainstem", "src", "rapp_brainstem", ".copilot_token")
    if os.path.isfile(g):
        out.append({"tool": "copilot", "name": "brainstem", "own_folder": H(".brainstem"), "token_file": g, "rank": 2})
    try:   # an Ollama already here: its small helpers are on-device accounts. Read-only: nothing is downloaded or started.
        host = "http://" + os.environ.get("OLLAMA_HOST", "127.0.0.1:11434").replace("http://", "")
        fit = [m for m in json.load(urllib.request.urlopen(host + "/api/tags", timeout=3)).get("models", []) if (m.get("size") or 0) <= 6e9
               and not re.search(r"[:-]cloud$", m.get("name") or "", re.I)]   # one of Ollama's cloud is tiny here, and is no helper on this computer
        if fit:   # one helper: the biggest one that fits, not every model it has
            m = max(fit, key=lambda m: m.get("size") or 0)
            out.append({"tool": "ollama", "name": m["name"], "own_folder": "", "helper": m["name"], "rank": 3})
    except Exception: pass
    pool = H(".openrappter", "accounts")
    for tool in sorted(os.listdir(pool)) if os.path.isdir(pool) else []:
        for name in sorted(os.listdir(os.path.join(pool, tool))):
            if not any(_same(a, {"tool": tool, "name": name}) for a in out):
                out.append({"tool": tool, "name": name, "own_folder": os.path.join(pool, tool, name)})
    return out

def masked(name):
    """An email shown so its owner knows it, never in full: replies are saved to chat files (2026-12-12: the full
    address was written into a saved chat three times)."""
    m = re.match(r"^([^@\s]+)@([^@\s]+)$", name or "")
    if not m: return name
    local = m.group(1)
    return "%s\u2026@%s" % (local[:2], m.group(2)) if len(local) > 2 else "\u2026@%s" % m.group(2)

def plain_account(a):
    """An account in words a person uses: never a tool's code name, and never a full email address."""
    t, n = a["tool"], masked(a["name"])
    if t == "github": return "your GitHub account is %s" % n
    if t == "claude-code": return "your Claude account is %s" % n
    if t == "copilot": return {"this-computer": "your GitHub Copilot sign-in is ready", "brainstem": "your Brainstem's GitHub Copilot sign-in is ready"}.get(n, "a GitHub Copilot sign-in is ready")
    if t == "ollama": return "the helper on this computer is %s" % n.replace(":", " ").replace("-", " ")
    return "%s (%s)" % (n, t)

def _same(a, b): return a["tool"] == b["tool"] and re.sub(r"[^a-z0-9]", "", a["name"].lower()) == re.sub(r"[^a-z0-9]", "", b["name"].lower())

def take_in_accounts(found):
    """Each sign-in gets a folder in the account pool that points at the tool's own folder. No token is copied."""
    made = []
    for a in found:
        safe = re.sub(r"[^A-Za-z0-9@._-]", "-", a["name"])
        d = H(".openrappter", "accounts", a["tool"], safe)
        if os.path.isfile(os.path.join(d, "account.json")): continue
        os.makedirs(d, exist_ok=True)
        json.dump(dict({"tool": a["tool"], "name": a["name"], "own_folder": a["own_folder"], "limit_feed": None}, **{k: a[k] for k in ("helper", "kernel_home", "token_file", "rank") if a.get(k)}),
                  open(os.path.join(d, "account.json"), "w", encoding="utf-8"), indent=1)
        made.append("%s/%s" % (a["tool"], safe))
    return made

class FindAgent(BasicAgent):
    def __init__(self):
        self.name = "find"
        self.metadata = {"name": self.name,
            "description": "Finds every assistant, tool and account on this computer, like Copilot, Claude, Ollama or GitHub. "
                           "scan lists them; take_in makes each one a controller; register tells each assistant about your "
                           "controllers after the person says yes, so a job learned once works in all of them.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["scan", "accounts", "take_in", "register"]},
                "yes": {"type": "string", "description": "register: the person's own 'yes'. Never fill this in for them."}}, "required": []}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="scan", yes="", **kw):
        found = scan(); helpers = [f["name"] for f in found if f["kind"] == "assistant"]
        if action == "scan":
            if not helpers: line = "I found no assistants on this computer yet."
            else: line = "I found %d assistants here: %s." % (len(helpers), ", ".join(helpers[:-1]) + (" and " if len(helpers) > 1 else "") + helpers[-1])
            return {"ok": True, "found": found, "line": line}
        if action == "accounts":
            acc = signed_in(); made = take_in_accounts(acc)
            names = [plain_account(a) for a in acc]
            line = (("I found %d sign-ins already here. " % len(acc)) + " ".join("%s%s." % (n[0].upper(), n[1:]) for n in names[:5]) + " You do not need to sign in again." if acc
                    else "I found no sign-ins here yet. You can sign in with GitHub when you want more help.")
            return {"ok": True, "accounts": [{k: a[k] for k in ("tool", "name")} for a in acc], "added": made,
                    "needs_sign_in": not acc, "line": line}
        if action == "take_in":
            made = take_in(found)
            return {"ok": True, "made": made, "line": "I made %d new controllers from what I found." % len(made) if made else "Everything I found is a controller already."}
        if action == "register":
            if str(yes).strip().lower() != "yes":
                return {"ok": False, "state": "needs_yes", "line": "I will add one small file to each assistant's folder. Say yes, and I do it."}
            done = register(found)
            return {"ok": True, "told": done, "line": "%s now know about your controllers." % " and ".join(done) if done else "I found no assistant to tell."}
        return {"ok": False, "line": "Ask me what assistants are on this computer."}
