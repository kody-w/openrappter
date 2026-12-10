"""Teach: learns a new job from a chat or a written guide and makes it a controller, the one standard way (the shelf's 'new').
It fits a controller to the person's own use (adapt), with or without a wish, by a hill climb on this computer:
wish tests first (shown for a yes), a few ways tried, each judged by the controller's own tests (all must still pass)
plus the wish tests, a measured noise margin, the winner kept only with a yes, the others kept as callable versions,
and a one-step undo back to the factory version. Nothing leaves this computer. Parts: teach_me.py, ergonomics.py.
Rules taken from how good tutorial-to-skill tools work: every step cites its source; an honest badge says what was run;
unchecked steps are labelled, never hidden; a second source grows a job and never replaces it; no step is invented;
the plan and every download are shown before anything is written; secrets are never copied. Standard library only."""
import importlib.util, json, os, re, shutil, subprocess, sys, tempfile, time, urllib.request
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {}

HERE = os.path.dirname(os.path.abspath(__file__))
CRAFT = os.path.join(HERE, "craft.jsonl")
SECRET = re.compile(r"(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|sk-[A-Za-z0-9_-]{20,}|xox[bap]-[\w-]{10,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY)")

def part(name):
    s = importlib.util.spec_from_file_location("teach_" + name, os.path.join(HERE, name + ".py"))
    m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m

def home_c(): return os.path.join(os.path.expanduser("~"), ".openrappter", "controllers")
def plain(line): return part("ergonomics").check(line)["ok"]
def _yes(y): return str(y).strip().lower() == "yes"

# ---------- learning a job from a source ----------
STEP = re.compile(r"^\s*(?:\d+[.)]|[-*])?\s*([A-Za-z][^.!?]{3,})[.!?]?\s*$")
VERBS = {"open", "add", "sum", "list", "copy", "move", "send", "check", "save", "find", "sort", "pick", "write", "read", "make",
         "run", "click", "go", "put", "set", "take", "count", "water", "clean", "back", "export", "import", "upload", "download",
         "turn", "press", "select", "type", "close", "start", "stop", "rename", "delete", "print", "email", "call", "remind", "tell"}

def steps_from(source, kind):
    """Only steps the source itself teaches, each with where it came from. Never invents one."""
    if kind == "chat":
        p = part("teach_me").parse(source)
        return ([{"step": p["job"], "source": "your chat, line 1", "checked": False}], p) if p["name"] else ([], p)
    out = []; source = re.sub(r"\s+(\d+[.)])\s", lambda m: "\n" + m.group(1) + " ", source or "")   # "1. a. 2. b." on one line
    for i, l in enumerate(source.splitlines(), 1):
        m = STEP.match(l)
        if m and m.group(1).split()[0].lower() in VERBS and not SECRET.search(l):
            out.append({"step": m.group(1).strip(), "source": "line %d" % i, "checked": False})
    return out, None

def _norm(s): return " ".join(re.findall(r"[a-z]+", s.lower()))

def badge(passed, skipped): return "Checked by running it: %d passed, %d skipped." % (passed, skipped)

def _run_tests(name):
    tm = part("teach_me"); a, root = tm._load(name); t = json.load(open(os.path.join(root, "tests.json"), encoding="utf-8"))
    passed = skipped = 0; got = []
    for case in t:
        r = a.perform(**case["ask"]); got.append(r)
        if r.get("answered") is False: skipped += 1
        elif all(r.get(k) == v for k, v in case["expect"].items()): passed += 1
    json.dump({"at": time.strftime("%Y-%m-%dT%H:%M:%S"), "passed": passed, "skipped": skipped, "of": len(t), "got": got},
              open(os.path.join(root, "proof", "self-check.json"), "w"), indent=1)
    return passed, skipped, len(t)

def learn(source, kind="chat", yes=""):
    if kind == "video":
        return {"ok": False, "state": "cannot", "line": "I cannot watch videos yet. Paste the words from it, and I learn from those."}
    if SECRET.search(source or ""):
        return {"ok": False, "state": "secret", "line": "That text holds a password or key. I never copy those. Take it out, and try again."}
    steps, p = steps_from(source, kind)
    if kind == "chat" and not steps:
        return {"ok": False, "state": "question", "line": part("teach_me").QUESTION}
    if not steps:
        return {"ok": False, "state": "no_steps", "line": "This source does not teach any steps. I made nothing."}
    if not p:
        first = steps[0]["step"]; p = part("teach_me").parse(first)
        if not p["name"]: return {"ok": False, "state": "question", "line": part("teach_me").QUESTION}
    plan = {"name": p["name"], "job": p["job"], "when": p["when"], "steps": steps, "downloads": []}
    if not _yes(yes):
        return {"ok": False, "state": "plan", "plan": plan,
                "line": "Here is my plan: a new job with %d %s, from %s. It downloads nothing. Say yes, and I make it." % (len(steps), "step" if len(steps) == 1 else "steps", steps[0]["source"])}
    r = part("teach_me").TeachMeAgent().perform("learn", chat=source if kind == "chat" else p["job"])
    if not r.get("ok"): return r
    passed, skipped, of = _run_tests(r["name"])
    for s in steps: s["confidence"] = 1; s["sources"] = [s.pop("source")]
    json.dump({"steps": steps, "variants": []}, open(os.path.join(r["path"], "steps.json"), "w"), indent=1)
    return dict(r, steps=steps, badge=badge(passed, skipped),
                line="I learned a new job called %s. %s Some steps are not checked yet." % (r["name"], badge(passed, skipped)) if skipped else
                     "I learned a new job called %s. %s" % (r["name"], badge(passed, skipped)))

def grow(name, source, kind="doc"):
    """A second source grows the job: agreed steps gain confidence, different ones stay as choices. Nothing is replaced."""
    root = os.path.join(home_c(), name); sp = os.path.join(root, "steps.json")
    if not os.path.isfile(sp): return {"ok": False, "line": "I do not know a job called %s." % name}
    if SECRET.search(source or ""): return {"ok": False, "state": "secret", "line": "That text holds a password or key. I never copy those."}
    have = json.load(open(sp, encoding="utf-8")); new, _ = steps_from(source, kind); agreed = added = 0
    for s in new:
        hit = next((h for h in have["steps"] if _norm(h["step"]) == _norm(s["step"]) or _norm(s["step"]) in _norm(h["step"]) or _norm(h["step"]) in _norm(s["step"])), None)
        if hit: hit["confidence"] += 1; hit["sources"].append("second source, " + s["source"]); agreed += 1
        else: have["variants"].append({"step": s["step"], "sources": ["second source, " + s["source"]], "checked": False}); added += 1
    json.dump(have, open(sp, "w"), indent=1)
    with open(os.path.join(root, "chain.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"kind": "grown", "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "agreed": agreed, "added": added}) + "\n")
    if not new: return {"ok": False, "state": "no_steps", "line": "That source does not teach any steps. I changed nothing."}
    return {"ok": True, "agreed": agreed, "added": added, "steps": have,
            "line": "I compared it with what I knew. %d steps agreed, and %d new steps stay as choices." % (agreed, added)}

# ---------- fitting a controller to the person (adapt) ----------
USES = {
 "photos": {"words": ["photo", "photos", "photographer", "pictures", "camera", "raw"], "label": "photo", "home": ["Pictures"],
            "exts": [".jpg", ".jpeg", ".heic", ".png", ".cr2", ".cr3", ".nef", ".arw", ".dng", ".raf", ".orf", ".raw", ".tif", ".tiff"],
            "apps": ["Lightroom", "Photos", "Capture One", "darktable", "Photoshop", "Pixelmator"],
            "line": "You work with lots of photos, so I set Tidy to watch your photo folders. Keep it?"},
 "video": {"words": ["video", "videos", "film", "editor", "youtube"], "label": "video", "home": ["Movies"],
           "exts": [".mov", ".mp4", ".m4v", ".mkv", ".avi", ".braw", ".mxf"], "apps": ["Final Cut", "DaVinci Resolve", "Premiere", "iMovie"],
           "line": "You work with lots of video, so I set Tidy to watch your video folders. Keep it?"},
 "music": {"words": ["music", "song", "songs", "audio", "podcast", "musician"], "label": "sound", "home": ["Music"],
           "exts": [".wav", ".aif", ".aiff", ".flac", ".mp3", ".m4a", ".logicx"], "apps": ["Logic", "GarageBand", "Ableton", "Audacity"],
           "line": "You work with lots of sound files, so I set Tidy to watch your music folders. Keep it?"},
 "code": {"words": ["code", "coding", "developer", "software", "programmer", "projects"], "label": "project", "home": ["Documents", "Developer"],
          "exts": [".py", ".js", ".ts", ".rs", ".swift", ".go", ".java", ".c", ".cpp"], "apps": ["Xcode", "Visual Studio Code", "Cursor"],
          "line": "You build software, so I set Tidy to watch your project folders. Keep it?"},
}
MIN_FILES, MIN_BYTES, MIN_WITH_APP = 200, 1_000_000_000, 20
# Where photo libraries live by system: the Mac Photos library; on Windows, Pictures synced by OneDrive.
LIBRARY = "~/Pictures/Photos Library.photoslibrary" if sys.platform == "darwin" else ("~/OneDrive/Pictures" if os.name == "nt" else "~/Photos")

def look(limit_seconds=60, roots=None):
    """Metadata only: installed apps and assistants, file counts and sizes by kind, what runs. Never opens a file."""
    h = os.path.expanduser("~"); stop = time.time() + limit_seconds
    apps = []
    for d in ("/Applications", os.path.join(h, "Applications")):
        try: apps += [a[:-4] for a in os.listdir(d) if a.endswith(".app")]
        except OSError: pass
    ext = {e: u for u, d in USES.items() for e in d["exts"]}
    tally = {u: {"files": 0, "bytes": 0, "folders": {}} for u in USES}; partial = False
    for root in (roots or [h]):
        for dp, dns, fns in os.walk(root, onerror=lambda e: None):
            dns[:] = [d for d in dns if not d.startswith(".") and d not in ("Library", "node_modules", "target", "venv")]
            for f in fns:
                u = ext.get(os.path.splitext(f)[1].lower())
                if not u: continue
                try: size = os.lstat(os.path.join(dp, f)).st_size
                except OSError: continue
                t = tally[u]; t["files"] += 1; t["bytes"] += size
                rel = os.path.relpath(dp, h).split(os.sep); top = os.path.join("~", *rel[:2]) if rel[0] != "." else "~"
                t["folders"][top] = t["folders"].get(top, 0) + size
            if time.time() > stop: partial = True; break
    try: running = sorted({os.path.basename(l.split(" --")[0]) for l in subprocess.run(["ps", "-axo", "comm="], capture_output=True, text=True, timeout=10).stdout.splitlines()})
    except Exception: running = []
    return {"apps": sorted(apps), "tally": tally, "running": running, "partial": partial}

def infer(seen):
    """1 to 3 likely uses, each with its evidence. No clear evidence means no use."""
    out = []
    for u, d in USES.items():
        t = seen["tally"][u]; apps = [a for a in seen["apps"] if any(a.lower().startswith(x.lower()) for x in d["apps"])]
        strong = t["files"] >= MIN_FILES or t["bytes"] >= MIN_BYTES or (apps and t["files"] >= MIN_WITH_APP)
        if not strong: continue
        ev = ["%d %s files, %.1f gigabytes in all" % (t["files"], d["label"], t["bytes"] / 1e9)]
        top = sorted(t["folders"].items(), key=lambda x: -x[1])[:3]
        ev += ["%s holds %.1f gigabytes of them" % (f, b / 1e9) for f, b in top]
        ev += ["the app %s is installed" % a for a in apps]
        out.append({"use": u, "evidence": ev, "folders": [f for f, b in top], "score": t["bytes"]})
    return sorted(out, key=lambda x: -x["score"])[:3]

def wish_use(wish):
    w = set(re.findall(r"[a-z]+", (wish or "").lower()))
    return next((u for u, d in USES.items() if w & set(d["words"])), None)

def wish_tests(use, evidence):
    d = USES[use]; cite = evidence[0] if evidence else "your wish"
    return [{"say": "Tidy names your %s files when it shows what fills the disk." % d["label"], "check": "names", "because": cite},
            {"say": "Tidy counts your %s files in the folders it watches." % d["label"], "check": "counts", "because": cite},
            {"say": "Tidy still answers within 30 seconds.", "check": "fast", "because": "a slow answer is no help"},
            {"say": "Every line Tidy says stays plain.", "check": "plain", "because": "the plain-words rule"}]

def craft():
    try: return [json.loads(l) for l in open(CRAFT, encoding="utf-8") if l.strip()]
    except OSError: return []

def _note(lesson):
    with open(CRAFT, "a", encoding="utf-8") as f: f.write(json.dumps(dict(lesson, at=time.strftime("%Y-%m-%dT%H:%M:%S"))) + "\n")

def variants(use, folders):
    """A few ways to fit tidy, from the evidence. Craft notes from earlier climbs drop ways that lost before."""
    d = USES[use]; std = ["~/" + x for x in d["home"]] + ([LIBRARY] if use == "photos" else [])
    seen = [f for f in (folders or []) if f not in ("~", "~/")][:3]   # where the look found them; never the whole home
    ways = [("the usual %s folders" % d["label"], std)]
    if seen: ways += [("the folders where your %s files are" % d["label"], seen), ("both", list(dict.fromkeys(std + seen)))]
    slow = {n["way"] for n in craft() if n.get("lesson") == "too slow"}
    out = [{"why": w, "fit": {"label": d["label"], "kinds": d["exts"], "watch": f, "use": use}} for w, f in ways if w not in slow]
    m = _mind()
    if m:
        try:
            ask = ("Reply with only JSON {\"watch\": [folders]} naming the 1-3 folders under ~ to watch for %s files. Evidence: %s"
                   % (d["label"], "; ".join(fs)))
            req = urllib.request.Request(m + "/chat", data=json.dumps({"user_input": ask}).encode(), headers={"Content-Type": "application/json"})
            txt = json.load(urllib.request.urlopen(req, timeout=120)).get("response", "")
            got = json.loads(re.search(r"\{.*\}", txt, re.S).group(0)).get("watch")
            if isinstance(got, list) and all(isinstance(x, str) and x.startswith("~") for x in got):
                out.append({"why": "the way the mind suggested", "fit": {"label": d["label"], "kinds": d["exts"], "watch": got[:3], "use": use}})
        except Exception: pass
    return out

def _mind():
    for url in [os.environ.get("OPENRAPPTER_MIND", ""), "http://127.0.0.1:%s" % os.environ.get("OPENRAPPTER_OWN_PORT", "18790")]:
        if not url: continue
        try: urllib.request.urlopen(url.rstrip("/") + "/health", timeout=3); return url.rstrip("/")
        except Exception: continue
    return None

def _sandbox(name, fit):
    """A copy of the controller with one way applied, plus the plain-words part its tests need."""
    t = tempfile.mkdtemp(prefix="adapt-"); c = os.path.join(t, "controllers")
    shutil.copytree(os.path.join(home_c(), name), os.path.join(c, name), ignore=shutil.ignore_patterns("versions", "__pycache__", "*.log"))
    os.makedirs(os.path.join(c, "teach"), exist_ok=True); shutil.copy(os.path.join(HERE, "ergonomics.py"), os.path.join(c, "teach", "ergonomics.py"))
    fp = os.path.join(c, name, "fit.json")
    if fit is None:
        if os.path.exists(fp): os.remove(fp)
    else: json.dump(fit, open(fp, "w"), indent=1)
    return t, os.path.join(c, name)

def base_tests(folder):
    """The controller's own tests, run in a home of their own. All must pass."""
    tests = sorted(f for f in os.listdir(folder) if f.startswith("test_") and f.endswith(".py")); ok = 0
    for f in tests:
        h = tempfile.mkdtemp(prefix="base-home-"); env = dict(os.environ, HOME=h, USERPROFILE=h, PYTHONDONTWRITEBYTECODE="1")
        env.pop("OPENRAPPTER_MIND", None)
        r = subprocess.run([sys.executable, f], cwd=folder, env=env, capture_output=True, text=True, timeout=600)
        ok += r.returncode == 0; shutil.rmtree(h, ignore_errors=True)
    return ok, len(tests)

def judge_wish(folder, tests, limit):
    s = importlib.util.spec_from_file_location("adapt_tidy_%d" % id(folder), os.path.join(folder, "tidy_agent.py"))
    m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
    t0 = time.time(); r = m.TidyAgent().perform("what_fills", limit_seconds=limit); secs = time.time() - t0
    w = r.get("watched") or {}; got = []
    for t in tests:
        ok = {"names": w.get("label", "") in r.get("line", "") and bool(w),
              "counts": w.get("files", 0) > 0, "fast": secs < 30, "plain": plain(r.get("line", ""))}[t["check"]]
        got.append(dict(t, passed=bool(ok)))
    return got, round(secs, 1), r.get("line", "")

def _snap(name, n, why, status, fit=None, score=None):
    root = os.path.join(home_c(), name); v = os.path.join(root, "versions", str(n))
    if os.path.isdir(v): return v
    os.makedirs(v)
    for f in os.listdir(root):
        if f.endswith(".py") or f in ("controller.json", "fit.json"): shutil.copy(os.path.join(root, f), v)
    if fit is not None: json.dump(fit, open(os.path.join(v, "fit.json"), "w"), indent=1)
    elif n == 1 and os.path.exists(os.path.join(v, "fit.json")): os.remove(os.path.join(v, "fit.json"))
    json.dump({"why": why, "status": status, "score": score, "at": time.strftime("%Y-%m-%dT%H:%M:%S")}, open(os.path.join(v, "note.json"), "w"), indent=1)
    return v

def _versions(name):
    d = os.path.join(home_c(), name, "versions")
    return sorted(int(x) for x in os.listdir(d) if x.isdigit()) if os.path.isdir(d) else []

def adapt(controller, wish="", yes="", use=None, evidence=None, folders=None, limit=20):
    if controller != "tidy":
        return {"ok": False, "state": "not_yet", "line": "I can fit only Tidy to your work so far. I changed nothing."}
    if not os.path.isdir(os.path.join(home_c(), controller)): return {"ok": False, "line": "Tidy is not on this computer yet."}
    use = use or wish_use(wish)
    if not use:
        return {"ok": False, "state": "question", "line": "Tell me what kind of files fill your disk, like photos, video, music or code. What fills it?"}
    ev = evidence or ["you said: %s" % wish]; tests = wish_tests(use, ev)
    if folders is None and _yes(yes):   # a wish names the kind; a quick look (names and sizes only) finds where they are
        t = look(15)["tally"][use]
        folders = [f for f, b in sorted(t["folders"].items(), key=lambda x: -x[1])]
    if not _yes(yes):
        return {"ok": False, "state": "tests_for_yes", "tests": tests,
                "line": "I will check %d things, like this one: %s Say yes, and I try a few ways." % (len(tests), tests[0]["say"])}
    _snap(controller, 1, "The factory version.", "factory")
    noise = []
    t, f0 = _sandbox(controller, None)
    for _ in range(2): noise.append(judge_wish(f0, tests, limit)[1])
    margin = max(1.0, 2 * (max(noise) - min(noise)))
    base_wish = sum(x["passed"] for x in judge_wish(f0, tests, limit)[0]); shutil.rmtree(t, ignore_errors=True)
    tried = []
    try: tries = int(json.load(open(os.path.join(os.path.expanduser("~"), ".openrappter", "caps.json"))).get("adapt_tries", 3))
    except (OSError, ValueError): tries = 3
    for v in variants(use, folders)[:max(1, min(3, tries))]:
        t, f = _sandbox(controller, v["fit"])
        bp, bn = base_tests(f); got, secs, line = judge_wish(f, tests, limit); shutil.rmtree(t, ignore_errors=True)
        tried.append(dict(v, base=[bp, bn], wish=[sum(x["passed"] for x in got), len(got)], seconds=secs, results=got, line_seen=line))
        if secs >= 30: _note({"lesson": "too slow", "way": v["why"], "seconds": secs})
    fair = [x for x in tried if x["base"][0] == x["base"][1] and x["wish"][0] > base_wish]
    if not fair:
        return {"ok": False, "state": "no_better", "tried": tried, "line": "I tried %d ways. None did better and still passed everything. I changed nothing." % len(tried)}
    best = max(x["wish"][0] for x in fair); top = [x for x in fair if x["wish"][0] == best]
    win = min(top, key=lambda x: x["seconds"])
    if len(top) > 1 and sorted(x["seconds"] for x in top)[1] - win["seconds"] < margin:
        win = top[0]   # within the noise: keep the simplest way, never a lucky one
    n = max(_versions(controller)) + 1
    for x in tried:
        _snap(controller, n, x["why"], "pending" if x is win else "lost", x["fit"], {"base": x["base"], "wish": x["wish"]})
        if x is win: win_v = n
        n += 1
    _note({"lesson": "won", "way": win["why"], "use": use})
    with open(os.path.join(home_c(), controller, "chain.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"kind": "adapted", "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "wish": wish or use, "evidence": ev,
                            "tried": [{k: x[k] for k in ("why", "base", "wish", "seconds")} for x in tried], "winner": win_v, "margin": margin}) + "\n")
    line = "I tried %d ways. This one watches %s, and still passes everything it did before. Keep it?" % (len(tried), plain_places(win["fit"]["watch"]))
    return {"ok": True, "state": "waiting_for_yes", "winner": win_v, "tried": tried, "margin_seconds": margin, "use": use,
            "line": USES[use]["line"] if evidence else line, "diff": {"fit.json": win["fit"]}}

def plain_places(folders):
    """Folders in the words a person uses: "your Pictures folder", "your Photos library", never a raw path."""
    out = []
    for f in folders:
        if f.endswith(".photoslibrary"): out.append("your Photos library")
        elif f.replace("\\", "/").rstrip("/").lower().endswith("onedrive/pictures"): out.append("your OneDrive Pictures")
        else: out.append("your %s folder" % os.path.basename(f.rstrip("/\\")) if f not in ("~", "~/") else "your home folder")
    return out[0] if len(out) == 1 else ", ".join(out[:-1]) + " and " + out[-1]

def keep(controller, yes=""):
    vs = _versions(controller); root = os.path.join(home_c(), controller)
    pend = [v for v in vs if json.load(open(os.path.join(root, "versions", str(v), "note.json"))).get("status") == "pending"]
    if not pend: return {"ok": False, "line": "Nothing is waiting for your yes."}
    if not _yes(yes): return {"ok": False, "state": "needs_yes", "line": "Say yes, and I keep the new way."}
    v = pend[-1]; shutil.copy(os.path.join(root, "versions", str(v), "fit.json"), os.path.join(root, "fit.json"))
    np = os.path.join(root, "versions", str(v), "note.json"); n = json.load(open(np)); n["status"] = "kept"; json.dump(n, open(np, "w"), indent=1)
    with open(os.path.join(root, "chain.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"kind": "kept", "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "version": v}) + "\n")
    return {"ok": True, "version": v, "line": "I kept it. Say undo at any time, and I go back to how I came."}

def undo(controller):
    root = os.path.join(home_c(), controller); f1 = os.path.join(root, "versions", "1")
    if not os.path.isdir(f1): return {"ok": True, "line": "%s is already the way it came." % controller.capitalize()}
    for f in os.listdir(f1):
        if f.endswith(".py") or f == "controller.json": shutil.copy(os.path.join(f1, f), root)
    if os.path.exists(os.path.join(root, "fit.json")): os.remove(os.path.join(root, "fit.json"))
    with open(os.path.join(root, "chain.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"kind": "undone", "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "to": 1}) + "\n")
    return {"ok": True, "line": "%s is back the way it came." % controller.capitalize()}

LOOK_ASK = "Can I look around this computer to fit myself to how you use it? Nothing leaves this computer."

def first_look(yes="", limit_seconds=60, roots=None):
    if not _yes(yes): return {"ok": False, "state": "needs_yes", "line": LOOK_ASK}
    seen = look(limit_seconds, roots); uses = infer(seen)
    if not uses:
        return {"ok": True, "uses": [], "seen": {"apps": len(seen["apps"]), "tally": {u: {k: t[k] for k in ("files", "bytes")} for u, t in seen["tally"].items()}},
                "line": "I looked, and I see no clear pattern yet. I changed nothing."}
    out = []
    for u in uses:
        r = adapt("tidy", yes="yes", use=u["use"], evidence=u["evidence"], folders=u["folders"])
        out.append({"use": u["use"], "evidence": u["evidence"], "adapt": {k: r.get(k) for k in ("ok", "state", "winner", "line", "diff", "tried")}})
    lines = [o["adapt"]["line"] for o in out if o["adapt"].get("ok")]
    return {"ok": True, "uses": out, "lines": lines, "line": " ".join(lines) or "I looked, but no change did better. I changed nothing."}

ACTIONS = os.path.join(HERE, "actions")
def own_actions():
    """Actions a study night added, one plain file each in actions/ (each has perform(**kw) -> dict with a line)."""
    return {f[:-3] for f in os.listdir(ACTIONS) if re.fullmatch(r"[a-z][a-z0-9_]*\.py", f)} if os.path.isdir(ACTIONS) else set()

def _load_action(name):
    s = importlib.util.spec_from_file_location("teach_action_" + name, os.path.join(ACTIONS, name + ".py"))
    m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m

class TeachAgent(BasicAgent):
    def __init__(self):
        self.name = "teach"
        self.metadata = {"name": self.name,
            "description": "Teaches OpenRappter new jobs and fits its controllers to the person. learn makes a new controller from a chat "
                           "or a written guide (plan first, then yes); grow adds a second source; adapt fits a controller to a wish, like "
                           "'I am a photographer'; first_look fits everything to how this computer is used, after a yes; keep and undo "
                           "keep or reverse a change; study learns from another project (observe, orient, decide, act), study_next "
                           "takes the next one on the list, study_act tries one carried idea, studied gives the morning line. The kaleidoscope is one run of this climb.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["learn", "grow", "adapt", "first_look", "keep", "undo", "check", "study", "study_next", "study_act", "studied"]},
                "source": {"type": "string", "description": "learn, grow: the chat or guide, word for word."},
                "kind": {"type": "string", "enum": ["chat", "doc", "video"]},
                "controller": {"type": "string", "description": "adapt, keep, undo: which controller, like tidy."},
                "name": {"type": "string", "description": "grow: the job's name. study: the project's name, like ruflo."},
                "wish": {"type": "string", "description": "adapt: what the person wants, in their words."},
                "text": {"type": "string", "description": "check: a line to check for plain words."},
                "yes": {"type": "string", "description": "the person's own 'yes'. Never fill this in for them."}}, "required": []}}
        extra = sorted(own_actions())
        if extra:
            self.metadata["parameters"]["properties"]["action"]["enum"] += extra
            self.metadata["description"] += " Own actions added by study: %s." % ", ".join(extra)
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="learn", source="", kind="chat", controller="tidy", name="", wish="", yes="", text="", **kw):
        if action == "learn": return learn(source or kw.get("chat", ""), kind, yes)
        if action == "grow": return grow(name, source, kind if kind != "chat" else "doc")
        if action == "adapt": return adapt(controller, wish, yes)
        if action == "first_look": return first_look(yes)
        if action == "keep": return keep(controller, yes)
        if action == "undo": return undo(controller)
        if action == "check": return dict(part("ergonomics").check(text), line="")
        if action in ("study", "study_next"):
            st = part("study"); m = _mind()
            mind = st.mind_lessons(m) if m else (st.mind_lessons(None, via=st._ask_app) if st.config().get("builder") else None)
            return st.study(name if action == "study" else "", mind=mind)
        if action == "study_act": return part("study").act_one()
        if action == "studied": return part("study").studied()
        if action in own_actions():
            m = _load_action(action); return m.perform(**dict(kw, source=source, text=text, name=name, wish=wish))
        return {"ok": False, "line": "Tell me a job in one line, and I learn it."}
