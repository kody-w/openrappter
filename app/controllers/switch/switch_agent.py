"""Switch: picks which assistant answers (Copilot, Claude, or a helper on this computer), and falls back on its own when
the free monthly help runs out. On the Free plan it never switches between Copilot's own helpers; it only falls back to
the helper on this computer. Part: on_device.py (sets up that helper with Ollama). Standard library only."""
import importlib.util, json, os, re, shutil, subprocess, sys, time, urllib.request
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
    named = os.environ.get("OPENRAPPTER_MIND", "")  # a named mind is the only one asked; never fall through to the person's kernel
    for url in [named] if named else ["http://127.0.0.1:%s" % os.environ.get("OPENRAPPTER_OWN_PORT", "18790")]:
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

# ---- the device layout (like Docker: throwaway container, lasting volume; like browser/AWS profiles: one folder per account) ----
# ~/.openrappter/accounts/<tool>/<name>/   one sign-in home each, with account.json (tool, name, limit feed); never a token elsewhere
# ~/.openrappter/companions/<name>/        chat.jsonl (every turn, which account answered), companion.json; it never moves
# ~/.openrappter/minds/                    throwaway: which mind answers for which account right now; deleting it loses nothing
def _oh(*p): return os.path.join(os.path.expanduser("~"), ".openrappter", *p)

def pool():
    """Every account folder on this device: tool, name, folder. Read from account.json; never a token."""
    out = []; root = _oh("accounts")
    for tool in sorted(os.listdir(root)) if os.path.isdir(root) else []:
        for name in sorted(os.listdir(os.path.join(root, tool))) if os.path.isdir(os.path.join(root, tool)) else []:
            d = os.path.join(root, tool, name)
            try: a = json.load(open(os.path.join(d, "account.json"), encoding="utf-8"))
            except (OSError, ValueError): a = {}
            out.append({"id": "%s/%s" % (tool, name), "tool": tool, "name": name, "folder": d, "mind_url": a.get("mind_url"),
                        "used_up": bool(a.get("used_up")), "rank": a.get("rank", 5)})
    # This app's own Copilot sign-in first, then the global Brainstem's, then the helper on this computer.
    return sorted(out, key=lambda a: (a["rank"], a["id"]))

def signed_in_here(kernel_home):
    """A Copilot sign-in already in a Brainstem home (its saved token file is there). Only checks that it exists."""
    return any(os.path.isfile(os.path.join(kernel_home, *p)) for p in (("src", "rapp_brainstem", ".copilot_token"), ("rapp_brainstem", ".copilot_token")))

def sign_in_works(kernel_home):
    """Does GitHub still accept the saved sign-in? False only on a clear no (401/403); None when it can't tell.
    (2026-12-13: 'Sign in again' said 'already here' for a token GitHub had rejected.)"""
    for p in (("src", "rapp_brainstem", ".copilot_token"), ("rapp_brainstem", ".copilot_token")):
        f = os.path.join(kernel_home, *p)
        if not os.path.isfile(f): continue
        try: tok = json.load(open(f)).get("access_token") or ""
        except (OSError, ValueError): return False
        if not tok: return False
        try:
            urllib.request.urlopen(urllib.request.Request("https://api.github.com/user", headers={"Authorization": "token " + tok}), timeout=8)
            return True
        except urllib.error.HTTPError as e:
            return False if e.code in (401, 403) else None
        except Exception:
            return None
    return False

def _account_json(a):
    try: return json.load(open(os.path.join(a["folder"], "account.json"), encoding="utf-8"))
    except (OSError, ValueError): return {}

def tripped(a):
    """A used-up account is tripped until its reset: skipped, never asked again each time."""
    until = _account_json(a).get("tripped_until")
    return bool(until) and time.strftime("%Y-%m-%d") < until

def trip(a, reset=None):
    j = _account_json(a)
    if not reset:
        y, m = int(time.strftime("%Y")), int(time.strftime("%m")); reset = "%04d-%02d-01" % (y + (m == 12), 1 if m == 12 else m + 1)
    j["tripped_until"] = reset; json.dump(j, open(os.path.join(a["folder"], "account.json"), "w", encoding="utf-8"), indent=1)

def cap(name, default):
    try: return int(json.load(open(_oh("caps.json"), encoding="utf-8")).get(name, default))
    except (OSError, ValueError): return default

def _starts_this_hour():
    try: rows = [json.loads(l) for l in open(_oh("minds", "starts.jsonl"), encoding="utf-8") if l.strip()]
    except OSError: rows = []
    return sum(1 for r in rows if time.time() - r.get("t", 0) < 3600)

def askable(a):
    """An account a mind can think with: a Brainstem sign-in home (Copilot) or the helper on this computer (Ollama).
    Other sign-ins (the GitHub CLI, Claude Code) are listed by find but are not asked through a mind."""
    if a.get("mind_url"): return True
    try: j = json.load(open(os.path.join(a["folder"], "account.json"), encoding="utf-8"))
    except (OSError, ValueError): j = {}
    return a["tool"] == "ollama" or (a["tool"] == "copilot" and bool(j.get("kernel_home") or j.get("token_file")))

def _companion(c):
    d = _oh("companions", c or "default"); os.makedirs(d, exist_ok=True); return d

def _comp_state(c):
    try: return json.load(open(os.path.join(_companion(c), "companion.json"), encoding="utf-8"))
    except (OSError, ValueError): return {}

def _turns(c):
    try: return [json.loads(l) for l in open(os.path.join(_companion(c), "chat.jsonl"), encoding="utf-8") if l.strip()]
    except OSError: return []

def _keep_turn(c, role, text, account=None, logs=""):
    row = {"role": role, "text": text, "account": account, "at": time.strftime("%Y-%m-%dT%H:%M:%S")}
    if logs: row["agent_logs"] = logs
    with open(os.path.join(_companion(c), "chat.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps(row) + "\n")

def _agent_calls(logs):
    """(name, result) pairs from a mind's agent_logs: `[Agent] result` blocks; a result may span lines."""
    import re
    calls = []
    for line in (logs or "").splitlines():
        m = re.match(r"^\[([A-Za-z_][A-Za-z0-9_]*)\] ?(.*)$", line)
        if m: calls.append([m.group(1), m.group(2)])
        elif calls: calls[-1][1] += "\n" + line
    return [(n, r) for n, r in calls]

def history_messages(turns):
    """Earlier turns as the mind should see them. An answer that ran agents goes back as real tool calls and their
    results, then the answer: a note in the text is not trusted the way the conversation's own structure is
    (bench 2026-12-12: text history 1/5 vs replayed calls 5/5 on 'did you actually check?')."""
    out = []
    for i, t in enumerate(turns):
        calls = _agent_calls(t.get("agent_logs", "")) if t.get("role") == "assistant" else []
        if calls:
            ids = ["call_h%d_%d" % (i, k) for k in range(len(calls))]
            out.append({"role": "assistant", "content": "", "tool_calls": [
                {"id": c, "type": "function", "function": {"name": n, "arguments": "{\"_note\": \"arguments not recorded\"}"}}
                for c, (n, _) in zip(ids, calls)]})
            out += [{"role": "tool", "tool_call_id": c, "content": r[:4000]} for c, (_, r) in zip(ids, calls)]
        out.append({"role": t["role"], "content": t["text"]})
    return out

def out_of_help(reply):
    """A reply that IS a limit refusal (so the account is used up), not an answer that happens to mention a limit.
    Only a short reply with no agent work counts: 'your disk exceeded 90%' after a real look is an answer."""
    text = (reply.get("response") or "").strip()
    if reply.get("agent_logs"): return False
    return len(text) <= 240 and any(w in text.lower() for w in OUT_WORDS)

def _own_mind(acct):
    """The app's own Brainstem, already awake, when this account's sign-in home is that Brainstem's home."""
    try: a = json.load(open(os.path.join(acct["folder"], "account.json"), encoding="utf-8"))
    except (OSError, ValueError, KeyError): return None
    home = a.get("kernel_home")
    if not home or os.path.realpath(os.path.expanduser(home)) != os.path.realpath(_oh("kernel")): return None
    url = "http://127.0.0.1:%s" % (os.environ.get("OPENRAPPTER_OWN_PORT") or "18790")
    try: urllib.request.urlopen(url + "/health", timeout=3); return url
    except Exception: return None

def _mind_for(acct):
    """A mind for this account: its own address if it names one, else the one minds/ says is running for it."""
    if acct.get("mind_url"): return acct["mind_url"].rstrip("/")
    own = _own_mind(acct)
    if own: return own
    try:
        m = json.load(open(_oh("minds", acct["id"].replace("/", "-") + ".json"), encoding="utf-8"))
        urllib.request.urlopen(m["url"] + "/health", timeout=3); return m["url"]
    except Exception: return None

_LAST_REFUSAL = [None]

def _budget():
    p = os.path.join(HERE, "..", "tidy", "budget.py")
    if not os.path.isfile(p): return None
    s = importlib.util.spec_from_file_location("switch_budget", p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m

def kernel_dir():
    """The pinned kernel the app carries: OPENRAPPTER_KERNEL_DIR, else beside the program the app noted at first start."""
    d = os.environ.get("OPENRAPPTER_KERNEL_DIR")
    if d and os.path.isfile(os.path.join(d, "run.sh")): return d
    for note in (_oh("kernel", "program"), _oh("program")):
        try: exe = open(note, encoding="utf-8").read().strip()
        except OSError: continue
        here = os.path.dirname(exe)
        for c in (os.path.join(os.path.dirname(here), "Resources", "kernel"), os.path.join(here, "kernel")):
            if os.path.isfile(os.path.join(c, "run.sh")): return c
    for c in ("/Applications/OpenRappter.app/Contents/Resources/kernel",
              os.path.expanduser("~/Applications/OpenRappter.app/Contents/Resources/kernel")):
        if os.path.isfile(os.path.join(c, "run.sh")): return c
    return None

def _free_port():
    import socket
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p

def start_mind(acct, wait=600):
    """A throwaway mind for one account: the pinned kernel, that account's own sign-in home, a free port. One per account."""
    k = kernel_dir()
    if not k: return None
    no = _budget().may_do_heavy("start a thinking part") if _budget() else None
    if no: _LAST_REFUSAL[0] = no; return None
    if _starts_this_hour() >= cap("mind_starts_per_hour", 4): return None   # a default-on limit; settings only tighten it
    os.makedirs(_oh("minds"), exist_ok=True)
    with open(_oh("minds", "starts.jsonl"), "a", encoding="utf-8") as f: f.write(json.dumps({"t": time.time(), "account": acct["id"]}) + "\n")
    try: a = json.load(open(os.path.join(acct["folder"], "account.json"), encoding="utf-8"))
    except (OSError, ValueError): a = {}
    home = os.path.expanduser(a.get("kernel_home") or os.path.join(acct["folder"], "kernel"))
    port = _free_port(); env = dict(os.environ, OPENRAPPTER_KERNEL_HOME=home, OPENRAPPTER_KERNEL_PORT=str(port))
    if acct["tool"] == "ollama": env["OPENRAPPTER_ON_DEVICE"] = a.get("helper") or acct["name"]
    if a.get("token_file"):   # a sign-in pointed at, read in place for this mind only: never written anywhere, never printed
        try:
            raw = open(a["token_file"], encoding="utf-8").read().strip()
            try: tok = json.loads(raw).get("access_token") or raw
            except ValueError: tok = raw
            env["GITHUB_TOKEN"] = tok
        except OSError: return None
    os.makedirs(_oh("minds"), exist_ok=True); lp = _oh("minds", acct["id"].replace("/", "-") + ".log")
    try:   # a mind's log is capped: over 1 megabyte, the older half goes (a good citizen never grows without end)
        if os.path.getsize(lp) > 1_000_000:
            keep = open(lp, "rb").read()[-500_000:]; open(lp, "wb").write(keep)
    except OSError: pass
    log = open(lp, "a")
    ps1 = os.path.join(k, "run.ps1")
    cmd = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1] if os.name == "nt" and os.path.isfile(ps1) else ["/bin/sh", os.path.join(k, "run.sh")]
    p = subprocess.Popen(cmd, env=env, stdout=log, stderr=log, stdin=subprocess.DEVNULL, start_new_session=(os.name != "nt"))
    url = "http://127.0.0.1:%d" % port
    json.dump({"url": url, "pid": p.pid, "account": acct["id"], "started": time.strftime("%Y-%m-%dT%H:%M:%S")},
              open(_oh("minds", acct["id"].replace("/", "-") + ".json"), "w"), indent=1)
    end = time.time() + wait
    while time.time() < end:
        try: urllib.request.urlopen(url + "/health", timeout=3); return url
        except Exception:
            if p.poll() is not None: return None
            time.sleep(2)
    return None

def _plain_ok(text):
    """The plain-words check from the teach controller beside this one, sentence by sentence."""
    p = os.path.join(HERE, "..", "teach", "ergonomics.py")
    try:
        s = importlib.util.spec_from_file_location("switch_erg", p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
    except Exception: return True
    import re as _re
    return all(m.check(x)["ok"] for x in _re.split(r"(?<=[.!?])\s+", text) if x.strip())

def _plainer(acct, ans, hist):
    """A small helper often writes long or passive sentences. Ask it once to say the same thing plainly; keep the plainer one."""
    if _plain_ok(ans): return ans
    try:
        again = ask_account(acct, "Say this again in short sentences, each under 20 words, in active voice. Keep every fact. "
                                  "Reply with only the new text:\n\n" + ans, [])
        again = (again or {}).get("response")
    except Exception: again = None
    return again if again and _plain_ok(again) else ans

FALLBACK_ALARM_AFTER = 3

def _fallback(c, cause, line):
    """A turn that fell back to a canned line. The third in a row raises one plain card naming the cause; it is not
    raised again until a real answer comes back (2026-12-13: 68 canned replies in 2.5 h and nobody knew)."""
    st = _comp_state(c); n = int(st.get("fallbacks", 0)) + 1; st["fallbacks"] = n
    if n >= FALLBACK_ALARM_AFTER and not st.get("fallback_alarm"):
        st["fallback_alarm"] = time.time()
        why = {"used_up": "My accounts look used up, so I can't think properly.",
               "unreachable": "I can't reach my thinking part, so I can't think properly.",
               "helper": "The helper on this computer isn't answering, so I can't think properly."}.get(cause, "I can't think properly right now.")
        need = {"id": "fallback-%d" % int(time.time()), "title": "%s My last %d answers were the fallback line. Say sign me in to fix it." % (why, n),
                "opts": [{"label": "OK", "rec": True}, {"label": "Later"}],
                "source": "switch", "created": time.time()}
        try:
            os.makedirs(_oh("needs"), exist_ok=True)
            json.dump(need, open(_oh("needs", need["id"] + ".json"), "w"))
        except OSError: pass
    json.dump(st, open(os.path.join(_companion(c), "companion.json"), "w"), indent=1)
    return line

ODD_SPACES = "\u202f\u00a0\u2009\u2007"


def exact_names(answer, logs):
    """File names quoted as the tools gave them. macOS puts a narrow space (U+202F) in screenshot names
    ('9.49.26\u202fPM'); the mind writes a plain space, so the name it shows is not the file's real name."""
    for name in set(re.findall(r"[^\n/]*[" + ODD_SPACES + r"][^\n/(]*", logs or "")):
        name = name.strip(" -")
        plain = re.sub("[" + ODD_SPACES + "]", " ", name)
        if plain != name and plain in answer:
            answer = answer.replace(plain, name)
    return answer


def _answered(c):
    st = _comp_state(c)
    if st.get("fallbacks") or st.get("fallback_alarm"):
        st.pop("fallbacks", None); st.pop("fallback_alarm", None)
        json.dump(st, open(os.path.join(_companion(c), "companion.json"), "w"), indent=1)

def ask_account(acct, text, history):
    m = _mind_for(acct) or start_mind(acct)
    if not m: return None
    body = {"user_input": text, "conversation_history": history}
    req = urllib.request.Request(m + "/chat", data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    try:
        d = json.load(urllib.request.urlopen(req, timeout=300))
    except urllib.error.HTTPError as e:   # the mind's refusal still says why in its body
        try: d = json.loads(e.read().decode("utf-8", "replace"))
        except Exception: raise e
    out = {"response": d.get("response") or "", "agent_logs": d.get("agent_logs") or ""}
    if not out["response"] and signed_out(d.get("error")): out["signed_out"] = True
    return out


def signed_out(err):
    """The mind's sign-in ran out (2026-12-13: 'Copilot auth failed (401): Bad credentials'): waiting won't help."""
    return bool(re.search(r"auth failed|bad credentials|\b401\b|sign in with github", str(err or ""), re.I))

class SwitchAgent(BasicAgent):
    def __init__(self):
        self.name = "switch"
        self.metadata = {"name": self.name,
            "description": "Picks who answers: Copilot, Claude, or a helper on this computer. which says who answers now; pick changes it; "
                           "setup and check set up the helper on this computer (Ollama) after the person says yes; ask sends an ask and falls back "
                           "to the helper on this computer when the free monthly help runs out.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["which", "pick", "check", "setup", "ask", "accounts", "swap", "sign_in", "signed_in", "stop", "remove"]},
                "account": {"type": "string", "description": "ask, swap: an account from 'accounts', like copilot/me."},
                "companion": {"type": "string", "description": "ask, swap: which companion is talking (its own chat and record)."},
                "assistant": {"type": "string", "enum": list(NAMES)},
                "copilot_helper": {"type": "string", "description": "pick: one of Copilot's own helpers (paid plans only)."},
                "text": {"type": "string", "description": "ask: the ask."},
                "on_device": {"type": "boolean", "description": "ask: true sends it to the helper on this computer."},
                "yes": {"type": "string", "description": "setup, remove: the person's own 'yes'. Never fill this in for them."}},
                "required": []}}
        super().__init__(name=self.name, metadata=self.metadata)

    def _sign_in(self, action):
        """GitHub Copilot sign-in, the regular Brainstem way: the kernel's own device code. No password is typed for the person."""
        own = _oh("kernel"); acct = {"id": "copilot/this-computer", "tool": "copilot", "name": "this-computer", "folder": _oh("accounts", "copilot", "this-computer")}
        os.makedirs(acct["folder"], exist_ok=True)
        if not os.path.isfile(os.path.join(acct["folder"], "account.json")):
            json.dump({"tool": "copilot", "name": "this-computer", "kernel_home": own}, open(os.path.join(acct["folder"], "account.json"), "w"), indent=1)
        m = _mind_for(acct) or start_mind(acct)
        if not m: return {"ok": False, "state": "refused" if _LAST_REFUSAL[0] else "error", "line": _LAST_REFUSAL[0] or "I could not start my thinking part to sign you in. Try again in a minute."}
        def post(path):
            req = urllib.request.Request(m + path, data=b"{}", headers={"Content-Type": "application/json"})
            return json.load(urllib.request.urlopen(req, timeout=60))
        if action == "sign_in":
            if signed_in_here(own) and sign_in_works(own) is not False:
                return {"ok": True, "state": "signed_in", "line": "Your GitHub Copilot sign-in is already here. I use it."}
            d = post("/login"); code, uri = d.get("user_code"), d.get("verification_uri") or "https://github.com/login/device"
            if not code: return {"ok": False, "line": "GitHub did not give me a sign-in code. Try again in a minute."}
            return {"ok": True, "state": "code", "code": code, "link": uri,
                    "line": "Open %s in your browser. Type the code (the one GitHub asks for) %s there. Then tell me: done." % (uri, code)}
        r = post("/login/poll"); st = r.get("status")
        if st == "ok": return {"ok": True, "state": "signed_in", "line": "Your GitHub Copilot sign-in works. I can help with anything now."}
        if st == "pending": return {"ok": False, "state": "pending", "line": "GitHub has not seen the code yet. Type it at the link, then tell me: done."}
        return {"ok": False, "state": st or "error", "line": "That sign-in did not finish. Say sign me in to get a new code."}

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
            r = od.perform({"setup": "start"}.get(action, action), yes=yes, **kw)
            helper = r.get("helper") or (r.get("ready") and r.get("fits"))
            if action in ("setup", "check") and helper and r.get("ok"):   # a helper that is set up joins the account pool
                d = _oh("accounts", "ollama", str(helper).replace(":", "-"))
                if not os.path.isfile(os.path.join(d, "account.json")):
                    os.makedirs(d, exist_ok=True)
                    json.dump({"tool": "ollama", "name": helper, "helper": helper}, open(os.path.join(d, "account.json"), "w"), indent=1)
            return r
        if action in ("sign_in", "signed_in"):
            return self._sign_in(action)
        if action == "swap":
            ids = [a["id"] for a in pool() if askable(a)]
            if assistant and not kw.get("account"): kw["account"] = assistant
            if not kw.get("account") and ids:   # "my other account": the next one after the one in use
                cur = _comp_state(kw.get("companion") or "default").get("account")
                kw["account"] = ids[(ids.index(cur) + 1) % len(ids)] if cur in ids else (ids[1] if len(ids) > 1 else ids[0])
            if kw.get("account") not in ids: return {"ok": False, "line": "I do not know that account. Ask me to list your accounts."}
            c = kw.get("companion") or "default"; st = _comp_state(c); st["account"] = kw["account"]
            json.dump(st, open(os.path.join(_companion(c), "companion.json"), "w"), indent=1)
            return {"ok": True, "account": kw["account"], "line": "I switched to your other account so I can keep going."}
        if action == "accounts":
            p = pool(); return {"ok": True, "accounts": [{k: a[k] for k in ("id", "tool", "name")} for a in p],
                                "line": "You have %d accounts here." % len(p) if p else "No accounts are here yet."}
        if action == "ask" and (pool() or kw.get("companion")):
            c = kw.get("companion") or "default"; p = pool(); st = _comp_state(c)
            want = kw.get("account") or st.get("account")
            p = [a for a in p if askable(a)]
            first = want or (p[0]["id"] if p else None)   # who would answer if nothing were used up
            p = [a for a in p if not tripped(a)]
            order = [a for a in p if a["id"] == want and not a["used_up"]] + [a for a in p if a["id"] != want and not a["used_up"]]
            hist = history_messages(_turns(c)[-40:])
            _keep_turn(c, "user", text)
            out_signed = False
            for a in order:
                try: got = ask_account(a, text, hist)
                except Exception: got = None
                if got and got.get("signed_out"): out_signed = True; continue
                if got and out_of_help(got): trip(a); continue
                ans, logs = (got or {}).get("response") or "", (got or {}).get("agent_logs") or ""
                if ans and a["tool"] == "ollama": ans = _plainer(a, ans, [{"role": t["role"], "content": t["text"]} for t in _turns(c)][-40:])
                if ans: ans = exact_names(ans, logs)
                if ans:
                    moved = bool(first) and a["id"] != first
                    if a["id"] != st.get("account"):
                        st["account"] = a["id"]; json.dump(st, open(os.path.join(_companion(c), "companion.json"), "w"), indent=1)
                    _keep_turn(c, "assistant", ans, a["id"], logs)
                    _answered(c)
                    return {"ok": True, "answered_by": a["id"], "answer": ans, "agent_logs": logs,
                            "line": ("I switched to your other account so I can keep going. " if moved else "") + ans}
            try: ans = ask_on_device(text)
            except Exception: ans = None
            if ans:
                _keep_turn(c, "assistant", ans, "on-device")
                return {"ok": True, "answered_by": "on-device", "answer": ans, "line": "Your accounts have no free help left, so the helper on this computer answered. " + ans}
            if any(a["tool"] == "ollama" for a in pool()):   # a helper is here but did not answer: say exactly that
                return {"ok": False, "answered_by": None, "line": _fallback(c, "helper", "I can't think of an answer right now: the helper on this computer did not answer. Ask me again in a minute.")}
            if out_signed:   # the sign-in ran out: say what to do, not "ask again in a minute"
                return {"ok": False, "answered_by": None, "signed_out": True, "line": _fallback(c, "signed_out", "Your Copilot sign-in ran out, so I can't think right now. Say \"sign me in\" and I'll show you a code to sign in again.")}
            if order:   # someone could have answered but did not: say that, not "used up"
                return {"ok": False, "answered_by": None, "line": _fallback(c, "unreachable", "I couldn't reach my thinking part just now. Your accounts still have help left. Ask me again in a minute.")}
            return {"ok": False, "answered_by": None, "line": _fallback(c, "used_up", "Your accounts have no free help left, and no helper is on this computer. I can still tell the time and keep notes.")}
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
            if _LAST_REFUSAL[0]: return {"ok": False, "state": "refused", "line": _LAST_REFUSAL[0]}
            return {"ok": False, "line": "Nobody could answer right now. Ask me to set up the helper on this computer."}
        return {"ok": False, "line": "Ask me who answers, or pick Copilot, Claude, or the helper on this computer."}
