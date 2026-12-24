"""Kaleidoscope: a controller that comes with every OpenRappter. It climbs one prompt over generations.
Works with no setup: the gallery and the shipped generations replay with no model and no browser driver.
'run' makes a new generation when a mind is attached; judging uses a browser on this computer if there is one,
else the generation is kept as "not judged yet". Standard library only."""
import glob, hashlib, json, os, re, shutil, subprocess, tempfile, time, urllib.request
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {}

HERE = os.path.dirname(os.path.abspath(__file__))
ZERO = "0" * 64

def _frames():
    try: return [json.loads(l) for l in open(os.path.join(HERE, "chain.jsonl"), encoding="utf-8") if l.strip()]
    except OSError: return []

def _canon(d): return json.dumps(d, sort_keys=True, separators=(",", ":"), ensure_ascii=False)

def chain_ok(frames):
    prev = ZERO
    for i, f in enumerate(frames):
        if f.get("n") != i or f.get("prev") != prev: return False
        if f.get("hash") != hashlib.sha256(_canon({"n": i, "prev": prev, "body": f["body"]}).encode()).hexdigest(): return False
        prev = f["hash"]
    return True

def _seal(body):
    fs = _frames(); prev = fs[-1]["hash"] if fs else ZERO; n = len(fs)
    f = {"n": n, "prev": prev, "body": body}
    f["hash"] = hashlib.sha256(_canon({"n": n, "prev": prev, "body": body}).encode()).hexdigest()
    open(os.path.join(HERE, "chain.jsonl"), "a", encoding="utf-8").write(json.dumps(f, ensure_ascii=False, separators=(",", ":")) + "\n")
    return f

def generations():
    out = []
    for d in sorted((d for d in os.listdir(HERE) if d.isdigit()), key=int):
        p = os.path.join(HERE, d)
        if not os.path.isfile(os.path.join(p, "index.html")): continue
        try: j = json.load(open(os.path.join(p, "judge.json"), encoding="utf-8"))
        except (OSError, ValueError): j = {}
        out.append({"gen": int(d), "page": os.path.join(p, "index.html"), "score": j.get("score"),
                    "judged": j.get("judged", True) and "score" in j, "kind": "%s-fold %s" % (j.get("metrics", {}).get("fold_class", "?"), j.get("metrics", {}).get("warmth", ""))})
    return out

def _mind():
    named = os.environ.get("OPENRAPPTER_MIND", "")  # a named mind is the only one asked; never fall through to the person's kernel
    for url in [named] if named else ["http://127.0.0.1:%s" % os.environ.get("OPENRAPPTER_OWN_PORT", "18790")]:
        try:
            urllib.request.urlopen(url.rstrip("/") + "/health", timeout=3); return url.rstrip("/")
        except Exception: continue
    return None

def _browser():
    if os.environ.get("OPENRAPPTER_NO_BROWSER"): return None
    for p in [os.environ.get("OPENRAPPTER_BROWSER", ""), "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
              "/Applications/Chromium.app/Contents/MacOS/Chromium", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]:
        if p and os.path.isfile(p): return p
    for n in ["google-chrome", "chromium", "chromium-browser", "msedge"]:
        if shutil.which(n): return shutil.which(n)
    return None

def judge(gen_dir):
    """Never fails: with a browser, a light check (loads and draws by 2 s); without one, 'not judged yet'."""
    page = os.path.join(gen_dir, "index.html"); b = _browser()
    if not b:
        j = {"judged": False, "status": "not judged yet", "why": "no browser on this computer to look at it"}
    else:
        shot = os.path.join(gen_dir, "shot.png")
        try:
            subprocess.run([b, "--headless=new", "--disable-gpu", "--virtual-time-budget=2000", "--window-size=640,640",
                            "--screenshot=" + shot, "file://" + page], capture_output=True, timeout=60)
            ok = os.path.isfile(shot) and os.path.getsize(shot) > 2000
            j = {"judged": True, "status": "looked at", "loads_and_draws": ok, "small_enough": os.path.getsize(page) <= 100_000}
        except Exception as e:
            j = {"judged": False, "status": "not judged yet", "why": "the browser did not answer: %s" % str(e)[:120]}
    json.dump(j, open(os.path.join(gen_dir, "judge.json"), "w", encoding="utf-8"), indent=1)
    return j

class KaleidoscopeAgent(BasicAgent):
    def __init__(self):
        self.name = "kaleidoscope"
        self.metadata = {"name": self.name,
            "description": "Makes moving kaleidoscope pictures and gets better each time. gallery shows every picture made so far; "
                           "replay opens one; run makes a new one.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["gallery", "replay", "run", "check"]},
                "gen": {"type": "integer", "description": "replay: which picture."}}, "required": []}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="gallery", gen=None, **kw):
        gens = generations()
        if action == "gallery":
            return {"ok": True, "page": os.path.join(HERE, "index.html"), "generations": gens}
        if action == "replay":
            g = next((x for x in gens if x["gen"] == int(gen or 0)), None)
            return {"ok": True, **g} if g else {"ok": False, "why": "no picture %s; there are %s" % (gen, [x["gen"] for x in gens])}
        if action == "check":
            return {"ok": chain_ok(_frames()) and bool(gens), "chain_ok": chain_ok(_frames()), "generations": len(gens)}
        if action == "run":
            mind = _mind()
            if not mind:
                return {"ok": False, "why": "Making a new picture needs a mind. Sign in first; the pictures already here still play."}
            ctl = [f["body"] for f in _frames() if f["body"].get("kind") == "controller"]
            c = ctl[-1] if ctl else {"prompt": "Build one self-contained index.html kaleidoscope that plays by itself.", "craft_notes": [], "version": 0}
            ask = c["prompt"] + "\n\nCraft notes:\n- " + "\n- ".join(c.get("craft_notes") or []) + "\n\nReply with only the HTML."
            try:
                req = urllib.request.Request(mind + "/chat", data=json.dumps({"user_input": ask}).encode(), headers={"Content-Type": "application/json"})
                text = json.load(urllib.request.urlopen(req, timeout=900)).get("response", "")
            except Exception as e:
                return {"ok": False, "why": "the mind did not answer: %s" % str(e)[:120]}
            m = re.search(r"```(?:html)?\s*(.*?)```", text, re.S); html = (m.group(1) if m else text).strip()
            if "<" not in html:
                return {"ok": False, "why": "the mind's answer had no page in it"}
            n = max([x["gen"] for x in gens] or [0]) + 1; d = os.path.join(HERE, str(n)); os.makedirs(d)
            open(os.path.join(d, "index.html"), "w", encoding="utf-8").write(html)
            j = judge(d)
            _seal({"kind": "result", "gen": n, "controller_version": c.get("version"), "judge": j,
                   "artifact_sha256": hashlib.sha256(html.encode()).hexdigest(), "made": time.strftime("%Y-%m-%dT%H:%M:%S")})
            return {"ok": True, "gen": n, "page": os.path.join(d, "index.html"), "judge": j}
        return {"ok": False, "why": "action is gallery, replay, run or check"}
