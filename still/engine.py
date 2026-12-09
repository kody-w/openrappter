"""OpenRappter with no model (open source, RAPP paper part 4, Shared Presents). The creature before sign-in: no model, only saved chats (working sets, RAPP paper part 4).
A saved chat records which agent ran on each turn and with what; replaying it runs the same agent files again on the
person's own file, with no model choosing anything. Signing in lights up the real mind; this stays as the floor.

    python3 static_mind.py <apps folder> "<the person's words>"   -> one JSON line: {"text", "app", "ran", "of"}
"""
import importlib.util, json, os, re, sys, types
from pathlib import Path

SIGN_IN = "Sign in once and I can understand anything you say, not just these."
QUIET = os.environ.get("STILL_QUIET_MISS") == "1"
DRY = os.environ.get("STILL_DRY") == "1"   # shadow run: say which saved app and step would answer; run nothing   # say nothing when no saved app fits (the app then answers its own way)


class BasicAgent:
    def __init__(self, name=None, metadata=None):
        self.name, self.metadata = name, metadata or {}


def shims():
    """Agent files import their base by one of a few names; answer to all of them, as a Brainstem does."""
    for n in ("basic_agent", "agents", "agents.basic_agent", "openrappter", "openrappter.agents", "openrappter.agents.basic_agent"):
        if n not in sys.modules:
            m = types.ModuleType(n); m.BasicAgent = BasicAgent; m.__path__ = []; sys.modules[n] = m


import hashlib


class Saved:
    """A saved chat as one brainstem.json transcript: each turn names its agent by fingerprint (agent_sha256).
    Its agent files live once, by fingerprint, in the agents folder beside the apps folder."""
    def __init__(self, path):
        self.path = Path(path); self.name = self.path.name[:-len(".brainstem.json")]


def store(root):
    """The shared agents folder: the nearest "agents" folder above a saved-chats folder (still/agents)."""
    for d in Path(root).resolve().parents:
        if (d / "agents").is_dir(): return d / "agents"
    return Path(root).resolve().parent / "agents"


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def agent_file(d, call=None):
    """The agent file a turn names. A transcript names it by fingerprint and the file must match exactly."""
    if isinstance(d, Saved):
        want = (call or {}).get("agent_sha256", "")
        p = store(d.path.parent) / f"{want[:16]}.py"
        if not want or not p.exists() or sha(p) != want:
            raise ValueError(f"the agent this chat names is missing or changed ({(call or {}).get('name')})")
        return p
    return d / "agent.py"


def _base(d):
    """The folder a saved chat's own files (like samples/) sit in."""
    return d.path.parent if isinstance(d, Saved) else d


def load_agent(d, call=None):
    """Hotload only the agent this turn names (nothing else is loaded)."""
    shims()
    p = agent_file(d, call)
    spec = importlib.util.spec_from_file_location(f"agent_{p.stem}_{d.name}".replace("-", "_"), p)
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    found = [v for v in vars(m).values() if isinstance(v, type) and v.__module__ == m.__name__ and hasattr(v, "perform")
             and v.__name__.endswith("Agent") and v.__name__ != "BasicAgent"]
    if call and call.get("name") and any(v.__name__ == call["name"] for v in found):
        return next(v for v in found if v.__name__ == call["name"])()
    return found[-1]()


def apps(root):
    """Every saved chat: brainstem.json transcripts, and (still working) the older app folders."""
    root = Path(root)
    for d in sorted(root.iterdir()) if root.is_dir() else []:
        if d.is_dir() and all((d / f).exists() for f in ("working_set.json", "agent.py", "manifest.json")):
            yield d, json.loads((d / "manifest.json").read_text(encoding="utf-8")), json.loads((d / "working_set.json").read_text(encoding="utf-8"))
        elif d.name.endswith(".brainstem.json"):
            t = json.loads(d.read_text(encoding="utf-8"))
            yield Saved(d), t.get("manifest", {}), t


def pin(app_dir, out_root):
    """Turn an older app folder into a brainstem.json transcript plus its agent file stored by fingerprint."""
    app_dir = Path(app_dir); h = sha(app_dir / "agent.py")
    st = store(out_root); st.mkdir(parents=True, exist_ok=True)
    (st / f"{h[:16]}.py").write_bytes((app_dir / "agent.py").read_bytes())
    ws = json.loads((app_dir / "working_set.json").read_text(encoding="utf-8"))
    for t in ws["turns"]:
        for c in t.get("agent_calls", []): c["agent_sha256"] = h
    t = {"brainstem_version": "openrappter", "session_id": app_dir.name, "manifest": json.loads((app_dir / "manifest.json").read_text(encoding="utf-8")), "turns": ws["turns"]}
    out = Path(out_root) / f"{app_dir.name}.brainstem.json"
    out.write_text(json.dumps(t, indent=1), encoding="utf-8"); return out


COMMON = set("the and are you your what how much many have has can for with this that there here from into about any all some me my our its was were will would could should please tell show give get make let just one ones now then".split())


def words(s):
    return set(re.findall(r"[a-z]{3,}", s.lower())) - COMMON


# Everyday words a person uses, mapped to the words store apps use about themselves.
SAME = {"spreadsheet": "csv", "sheet": "csv", "excel": "csv", "rows": "csv", "journal": "thought", "diary": "thought",
        "private": "secrets", "secret": "secrets", "password": "secrets", "passwords": "secrets",
        "drive": "disk", "gigabytes": "space", "tidy": "clean", "stuff": "files", "largest": "biggest"}


# An ask that hands the job to another helper by name ("ask your team room ...", "use X to ...", "... using the Y helper")
# belongs to that helper, so no saved chat should speak. "tell me", "let us", "have you" stay ordinary asks.
NAMED = re.compile(r"^(?:(?:please|can|could|would|will)\s+)*(?:you\s+)?(?:ask|use|tell|have|let)\s+(?!(?:me|us|you|it|i)\b)\w"
                   r"|\b(?:using|via|through)\s+(?:the|your|our)\s+\w+", re.I)


# A second shape of the same thing: "have X tell...", "get X to...", "using X, ..." (from the other climber).
ELSEWHERE = re.compile(r"\b(?:(?:ask|use|have|get|let)\s+(?!me\b|us\b|you\b|it\b|rid\b)\w[\w' ]{0,40}?\s+"
                       r"(?:to|how|what|whether|if|about|tell|check|find|say)\b|(?:using|via|through)\s+(?:the\s+|my\s+|your\s+)?\w[\w' ]{0,40}?,)", re.I)


def names_helper(said):
    return bool(NAMED.search(said.strip()))


def _about(m, ws):
    return words(" ".join([m.get("name", ""), m.get("summary", ""), m.get("description", "")]
                          + [t["content"] for t in ws["turns"] if t.get("role") == "user"]))


def new_subject(said, m, ws):
    """A word the saved chat never speaks of ('battery', 'calendar', 'tax'): the ask is about something else."""
    w = words(said); w |= {SAME[x] for x in w if x in SAME}
    return bool({x for x in w if SAME.get(x, x) not in _about(m, ws)} - set(SAME.values()) - PLACES)


# Where a thing is, or how sure the ask sounds, not what it is about: "on my computer", "almost", "says" never make a new subject.
PLACES = set("computer mac laptop machine documents pictures music videos photos right almost nearly says know list".split())


def score(said, m, ws, path):
    w = words(said); w |= {SAME[x] for x in w if x in SAME}
    about = _about(m, ws)
    s = len(w & about)
    if new_subject(said, m, ws): return len(w & _about(dict(m, summary=""), ws)) - 1 + (3 if path and Path(path).suffix.lstrip(".").lower() in about else 0)   # a new subject: no near-match help, the summary's verbs ('find') do not count, and one point less
    raw = lambda x: set(re.findall(r"[a-z]{3,}", x.lower()))
    if any(len(raw(said) & raw(t["content"])) >= 0.8 * max(1, len(raw(t["content"]))) for t in ws["turns"][:1] if t.get("role") == "user"): s += 1   # nearly the saved ask itself
    if path and Path(path).suffix.lstrip(".").lower() in about: s += 3
    return s


def dig(o, path):
    for part in path.split("."):
        if part.endswith("[]"): o = list(o.get(part[:-2], []))
        elif isinstance(o, list): o = [x.get(part) for x in o]
        else: o = o.get(part)
    return o


def plain(ans):
    if not isinstance(ans, dict): return str(ans)
    if ans.get("status") == "error": return "couldn't: " + str(ans.get("error") or ans.get("message") or "it failed")
    out = []
    for k, v in ans.items():
        if k in ("status", "note", "delimiter", "matched_on", "profile", "issues") or k.endswith("_count"): continue
        if isinstance(v, (int, float)) and not isinstance(v, bool): out.append(f"{v} {k.replace('_', ' ')}")
        elif isinstance(v, list) and v and all(isinstance(x, dict) and isinstance(x.get("key"), dict) for x in v):
            size = lambda x: next((n for n in x["key"].values() if isinstance(n, (int, float))), 0)
            unit = lambda x: " ".join(f"{n} {u}" if isinstance(n, (int, float)) and u.isupper() else str(n) for u, n in x["key"].items())
            ranked = sorted(v, key=lambda x: (-size(x), unit(x)))
            names = list(dict.fromkeys(unit(x) for x in ranked))
            out.append(f"{len(v)} {k.replace('_', ' ')} ({'; '.join(names[:5])})")
        elif isinstance(v, list): out.append(f"{len(v)} {k.replace('_', ' ')}")
    if "clean" in ans: out.append("no broken rows" if ans["clean"] else "some broken rows")
    return ", ".join(out[:5]) or "done"


def replay(d, ws, path):
    """Run every recorded step again. Files come from the person (else the shipped sample), wired values from earlier
    steps, the rest as recorded. Returns the lines, whether the sample was used, and how many steps ran."""
    steps = [t for t in ws["turns"] if t.get("agent_calls")]
    asks = [t["content"] for t in ws["turns"] if t.get("role") == "user"]
    done, lines, used_sample = [], [], False
    for i, turn in enumerate(steps):
        call = turn["agent_calls"][0]; kw = {}
        for k, v in call["args"].items():
            if isinstance(v, dict) and "from" in v:
                kw[k] = done[v["from"]].get(v["arg"], "")
            elif isinstance(v, dict):
                ex = str(v.get("example", ""))
                if ex.startswith("samples/") or os.path.isfile(ex):
                    if path: kw[k] = path
                    else: kw[k] = str(_base(d) / ex) if ex.startswith("samples/") else ex; used_sample = True
                elif "pick" in v:
                    choices = [str(x) for x in (dig(done[v["pick"]]["_ans"], v["at"]) or [])] if v["pick"] < len(done) else []
                    kw[k] = ex if ex in choices else ""
                else:
                    kw[k] = ex
            else:
                kw[k] = v
        kw = {k: x for k, x in kw.items() if x != ""}
        agent = load_agent(d, call)   # only the agent this turn names
        out = agent.perform(**kw)
        try: ans = json.loads(out) if isinstance(out, str) else out
        except Exception: ans = out
        done.append(dict(kw, _ans=ans, _agent=agent.__class__.__name__, _ok=not (isinstance(ans, dict) and ans.get("status") == "error")))
        lines.append(f"- {asks[i] if i < len(asks) else call['name']}: {plain(ans)}")
    # The check (paper part 4): the same agents ran, in the same order, as in the saved chat, and none failed.
    want = [t["agent_calls"][0]["name"] for t in steps]; ran = [x["_agent"] for x in done]
    same = ran == want and all(x["_ok"] for x in done)
    lines.append(f"The same {len(steps)} steps ran as in the saved chat." if same else "A step did not run as saved, so look again before trusting this.")
    return lines, used_sample, sum(1 for x, w in zip(done, want) if x["_agent"] == w and x["_ok"])


STOP = {"stop", "cancel", "never mind", "nevermind", "forget it"}
LEAVE = " (Or say stop to leave this.)"
ASKS = {"what", "whats", "what's", "how", "when", "who", "why", "where", "is", "are", "can", "could", "do", "does", "will", "should", "tell", "show", "open", "play", "send", "remind"}
def _new_ask(said):
    """True when a reply to a waiting question is really a new question (no path in it)."""
    t = said.strip().lower()
    if not t or _path_in(said): return False
    return t.endswith("?") or t.split()[0].rstrip(",") in ASKS
ALL = {"all", "whole row", "everything", "any", "default", "skip"}


def _path_in(said):
    m = re.search(r"((?:~|/)[^\s'\"]+\.[A-Za-z0-9]+)", said)
    p = os.path.expanduser(m.group(1)) if m else None
    return p if p and os.path.isfile(p) else None


FOLDERS = {"home": "home", "downloads": "Downloads", "download": "Downloads", "desktop": "Desktop", "documents": "Documents", "docs": "Documents"}
def _folder(said):
    """A folder word in what was said ("my downloads folder", "in Downloads") as the name the agents know, else None."""
    if re.search(r"(?:~|/|\\)\S", said): return None   # a path stays as said
    hit = [FOLDERS[w] for w in re.findall(r"[a-z]+", said.lower()) if w in FOLDERS]
    return hit[0] if hit else None


SPAN = {"day": 1, "week": 7, "month": 30, "year": 365}
def _days(said):
    """A span in words as days: "2 weeks" -> "14", "a month" -> "30"; a plain number stays."""
    m = re.search(r"(\d+(?:\.\d+)?|an?|one|two|three|six)?\s*(day|week|month|year)s?\b", said.lower())
    if not m: return said.strip()
    n = {"a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "six": 6}.get(m.group(1) or "a", None)
    n = n if n is not None else float(m.group(1))
    return str(int(n * SPAN[m.group(2)]))


def _json_safe(o):
    try: json.dumps(o); return o
    except Exception: return str(o)


def converse(root, said, state_file):
    """Fill the saved chat's details by asking the person, one at a time, then run the agent.py with their answers.
    The saved chat decides WHICH agent runs and in what order (on rails); the person supplies the details."""
    sf = Path(state_file)
    st = json.loads(sf.read_text(encoding="utf-8")) if sf.exists() else {}
    if st.get("app") and said.strip().lower().rstrip(".!") in STOP:
        sf.write_text(json.dumps({"last_app": st.get("app")}), encoding="utf-8"); return {"text": "Okay, I stopped that one.", "app": None, "ran": 0, "of": 0}
    found = {d.name: (d, mf, ws) for d, mf, ws in apps(root)}
    if st.get("app") in found and st.get("waiting") and _new_ask(said):
        st = {}; sf.write_text("{}", encoding="utf-8")   # a fresh question, not the answer: let the wait go (no pull back to it) and answer it
    if st.get("app") in found and st.get("waiting"):
        w = st.pop("waiting"); ans = said.strip()
        if w["kind"] == "file":
            p = _path_in(said)
            if not p: st["waiting"] = w; sf.write_text(json.dumps(st), encoding="utf-8"); return {"text": "I couldn't find that file. Drag it here or type where it is, like ~/Downloads/list.csv." + LEAVE, "app": st["app"], "ran": 0, "of": 0}
            st["kw"][w["arg"]] = p
        elif w["kind"] == "pick":
            low = ans.lower()
            got = [c for c in w["choices"] if re.search(r"\b" + re.escape(c.lower()) + r"\b", low)]
            if low.rstrip(".!") in ALL: st["kw"][w["arg"]] = ""
            elif got or not w["choices"]: st["kw"][w["arg"]] = ",".join(got) if got else ans
            else:
                st["waiting"] = w; sf.write_text(json.dumps(st), encoding="utf-8")
                return {"text": "Pick from: " + ", ".join(w["choices"][:12]) + ", or say all. (Say stop to leave this.)", "app": st["app"], "ran": st["step"], "of": 0}
        else:
            st["kw"][w["arg"]] = (_folder(ans) or ans) if w["arg"] == "folder" else _days(ans) if w["arg"] == "days" else ans
    elif st.get("app") in found and st["step"] < len([t for t in found[st["app"]][2]["turns"] if t.get("agent_calls")]):
        nxt = [t["content"] for t in found[st["app"]][2]["turns"] if t.get("role") == "user"][st["step"]]
        if not (said.strip().lower().rstrip(".!") in {"yes", "next", "go on", "ok", "okay", "sure"} or len(words(said) & words(nxt)) >= 1):
            st = {"last_app": st["app"]}
    if not st.get("app") and (names_helper(said) or ELSEWHERE.search(said)): return {"text": "", "app": None, "ran": 0, "of": 0}
    if not st.get("app"):
        path = _path_in(said)
        sc = lambda d, mf, ws: (lambda b: b + (2 if b >= 1 and not new_subject(said, mf, ws) and d.name == st.get("last_app") else 0))(score(said, mf, ws, path))
        ranked = sorted(((sc(d, mf, ws), d.name) for d, mf, ws in found.values()), reverse=True)
        if (not ranked or ranked[0][0] < 2) and QUIET: return {"text": "", "app": None, "ran": 0, "of": 0}
        if not ranked or ranked[0][0] < 1:
            can = ", ".join(f"{found[n][1]['name']} ({found[n][1].get('summary', '')[:70].rstrip('.')})" for _, n in ranked[:3]) or "nothing yet"
            return {"text": f"Before you sign in I can already do this on your computer: {can}. Say which one.\n\n{SIGN_IN}", "app": None, "ran": 0, "of": 0}
        st = {"app": ranked[0][1], "step": 0, "kw": {}, "done": [], "lines": [], "path": path, "last_app": st.get("last_app"),
              "named": {k: v for k, v in (("folder", _folder(said)),) if v}}
    d, mf, ws = found[st["app"]]
    if DRY: return {"text": "", "app": mf["name"], "ran": 0, "of": 0}
    steps = [t for t in ws["turns"] if t.get("agent_calls")]
    asks = [t["content"] for t in ws["turns"] if t.get("role") == "user"]
    while st["step"] < len(steps):
        call = steps[st["step"]]["agent_calls"][0]; kw = {}
        for k, v in call["args"].items():
            if not isinstance(v, dict): kw[k] = v; continue
            if "from" in v: kw[k] = st["done"][v["from"]]["kw"].get(v["arg"], ""); continue
            if k in st["kw"]: kw[k] = st["kw"][k]; continue
            if k in st.get("named", {}): kw[k] = st["kw"][k] = st["named"].pop(k); continue
            ex = str(v.get("example", ""))
            q = v.get("ask") or f"What should I use for {k.replace('_', ' ')}?"
            if ex.startswith("samples/") or "path" in k or "file" in k:
                if st.get("path"): kw[k] = st["kw"][k] = st["path"]; continue
                st["waiting"] = {"arg": k, "kind": "file"}; sf.write_text(json.dumps(st), encoding="utf-8")
                return {"text": f"{mf['name']}: {q} Drag the file here or type where it is." + LEAVE, "app": st["app"], "ran": st["step"], "of": len(steps)}
            if "pick" in v:
                prev = st["done"][v["pick"]]["ans"] if v["pick"] < len(st["done"]) else {}
                choices = [str(x) for x in (dig(prev, v["at"]) or []) if x is not None] if isinstance(prev, dict) else []
                st["waiting"] = {"arg": k, "kind": "pick", "choices": choices}; sf.write_text(json.dumps(st), encoding="utf-8")
                opts = (" Choose: " + ", ".join(choices[:12]) + ", or say all.") if choices else ""
                return {"text": f"{q}{opts}" + LEAVE, "app": st["app"], "ran": st["step"], "of": len(steps)}
            st["waiting"] = {"arg": k, "kind": "text"}; sf.write_text(json.dumps(st), encoding="utf-8")
            return {"text": q + LEAVE, "app": st["app"], "ran": st["step"], "of": len(steps)}
        kw = {k: x for k, x in kw.items() if x != ""}
        agent = load_agent(d, call)   # only the agent this turn names
        out = agent.perform(**kw)
        try: ans = json.loads(out) if isinstance(out, str) else out
        except Exception: ans = out
        ok = not (isinstance(ans, dict) and ans.get("status") == "error")
        st["done"].append({"kw": kw, "ans": _json_safe(ans), "agent": agent.__class__.__name__, "ok": ok})
        st["lines"].append(f"- {asks[st['step']] if st['step'] < len(asks) else call['name']}: {plain(ans)}")
        st["step"] += 1; st["kw"] = {}
        if st["step"] < len(steps):
            sf.write_text(json.dumps(st), encoding="utf-8")
            return {"text": f"{mf['name']}: {plain(ans)}.\nNext I can: {asks[st['step']]}.", "app": st["app"], "ran": st["step"], "of": len(steps)}
    want = [t["agent_calls"][0]["name"] for t in steps]; ran = [x["agent"] for x in st["done"]]
    same = ran == want and all(x["ok"] for x in st["done"])
    fp = st.get("path") or (st["done"][0]["kw"].get("path") if st["done"] else None)
    lines = [f"{mf['name']}" + (f" on {Path(fp).name}:" if fp else ":")] + st["lines"]
    lines.append(f"The same {len(steps)} steps ran as in the saved chat." if same else "A step did not run as saved, so look again before trusting this.")
    sf.write_text(json.dumps({"last_app": st["app"]}), encoding="utf-8")
    return {"text": "\n".join(lines + ["", SIGN_IN]), "app": mf["name"], "ran": sum(1 for x in st["done"] if x["ok"]), "of": len(steps)}


def main(root, said, state_file=None):
    return converse(root, said, state_file or os.path.join(os.path.expanduser("~"), ".openrappter", "hologram-chat.json"))


if __name__ == "__main__" and len(sys.argv) > 2 and sys.argv[1] == "--check":
    # Replay one saved chat with its own examples: {"ran": n, "of": m}. Used before a summoned chat is accepted.
    try:
        t = Path(sys.argv[2]); ws = json.loads(t.read_text(encoding="utf-8"))
        _, _, ran = replay(Saved(t), ws, None)
        print(json.dumps({"ran": ran, "of": len([x for x in ws["turns"] if x.get("agent_calls")])}))
    except Exception as e:
        print(json.dumps({"ran": -1, "of": 0, "why": f"{type(e).__name__}: {e}"}))
    sys.exit(0)

if __name__ == "__main__" and len(sys.argv) > 2 and sys.argv[1] == "--pin":
    for a in sys.argv[3:]: print(pin(a, sys.argv[2]))
    sys.exit(0)

if __name__ == "__main__":
    try:
        print(json.dumps(main(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)))
    except Exception as e:
        why = "the helper this saved chat needs is missing or was changed, so I won't run it" if isinstance(e, ValueError) else f"something went wrong ({type(e).__name__})"
        print(json.dumps({"text": f"I couldn't do that one: {why}.", "app": None, "ran": 0, "of": 0}))
