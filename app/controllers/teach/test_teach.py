"""Teach checks in a home of their own: learn, grow, adapt, first_look, keep, undo. Prints N of M; exits 1 unless all pass."""
import builtins, importlib.util, json, os, shutil, sys, tempfile
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="teach2-home-"); os.environ["HOME"] = home; os.environ["USERPROFILE"] = home
os.environ.pop("OPENRAPPTER_MIND", None); os.environ["OPENRAPPTER_OWN_PORT"] = "1"
def load(n, p):
    s = importlib.util.spec_from_file_location(n, p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
m = load("teach2_t", os.path.join(HERE, "teach_agent.py")); m.CRAFT = os.path.join(home, "craft.jsonl")
a = m.TeachAgent(); res = {}; lines = []
def keep(r): lines.append(r.get("line", "")); return r
ctl = os.path.join(home, ".openrappter", "controllers"); os.makedirs(ctl)
shutil.copytree(os.path.join(HERE, "..", "tidy"), os.path.join(ctl, "tidy"), ignore=shutil.ignore_patterns("__pycache__", "fit.json", "versions", "offers.json", "usage_left.json"))
r = keep(a.perform("learn", source="every Friday, sum my receipts"))
res["1 learn shows the plan first and writes nothing"] = r["state"] == "plan" and r["plan"]["downloads"] == [] and not os.path.isdir(os.path.join(ctl, "sum-receipts"))
r = keep(a.perform("learn", source="every Friday, sum my receipts", yes="yes"))
res["2 with a yes it makes the job with an honest badge"] = r["ok"] and r["badge"].startswith("Checked by running it: ") and "skipped" in r["badge"]
res["3 every step cites its source; unchecked steps say so"] = all(s["sources"] and s["checked"] is False for s in r["steps"])
r = keep(a.perform("learn", source="Our team likes Fridays. The weather was nice.", kind="doc"))
res["4 a source with no steps makes nothing (no invented steps)"] = r["state"] == "no_steps"
r = keep(a.perform("learn", source="x", kind="video"))
res["5 a video gets an honest 'not yet'"] = r["state"] == "cannot"
r = keep(a.perform("learn", source="1. Open the folder.\n2. Paste ghp_" + "abcdefghijklmnopqrstuvwxyz0123456789 here.", kind="doc"))
res["6 secrets are never copied"] = r["state"] == "secret"
r = keep(a.perform("grow", name="sum-receipts", source="1. Sum my receipts.\n2. Email the total to me.", kind="doc"))
st = r["steps"]
res["7 a second source grows the job, never replaces it"] = r["ok"] and r["agreed"] == 1 and r["added"] == 1 and st["steps"][0]["confidence"] == 2 and len(st["variants"]) == 1
r = keep(a.perform("adapt", controller="tidy", wish="I'm a photographer and my disk fills with huge photo files"))
res["8 adapt shows its wish tests for a yes first"] = r["state"] == "tests_for_yes" and len(r["tests"]) == 4
pics = os.path.join(home, "Pictures", "Shoots"); os.makedirs(pics)
for i in range(30): open(os.path.join(pics, "img%03d.cr2" % i), "wb").write(b"\0" * 50_000)
r = keep(a.perform("adapt", controller="tidy", wish="I'm a photographer and my disk fills with huge photo files", yes="yes"))
w = next(x for x in r["tried"] if r["ok"] and x["fit"] == r["diff"]["fit.json"])
res["9 the winner passes every base test and the wish tests"] = r["ok"] and w["base"][0] == w["base"][1] and w["wish"][0] == w["wish"][1]
res["10 nothing is kept before a yes"] = not os.path.exists(os.path.join(ctl, "tidy", "fit.json"))
res["11 the others stay as versions"] = len(m._versions("tidy")) == 1 + len(r["tried"])
res["12 keep needs a yes"] = keep(a.perform("keep", controller="tidy"))["state"] == "needs_yes"
keep(a.perform("keep", controller="tidy", yes="yes"))
fj = json.load(open(os.path.join(ctl, "tidy", "fit.json")))
res["13 kept: tidy watches photo folders, never the whole home"] = fj["label"] == "photo" and "~" not in fj["watch"] and any("Pictures" in w for w in fj["watch"])
keep(a.perform("undo", controller="tidy"))
res["13b the photo library place fits the system"] = ("photoslibrary" in m.LIBRARY) == (sys.platform == "darwin") and (("OneDrive" in m.LIBRARY) == (os.name == "nt"))
res["14 one step undo brings the factory version back"] = not os.path.exists(os.path.join(ctl, "tidy", "fit.json")) and \
    open(os.path.join(ctl, "tidy", "tidy_agent.py")).read() == open(os.path.join(HERE, "..", "tidy", "tidy_agent.py")).read()
res["15 first_look asks first"] = keep(a.perform("first_look"))["line"] == m.LOOK_ASK
empty = tempfile.mkdtemp(prefix="empty-")
r = m.first_look(yes="yes", limit_seconds=5, roots=[empty]); lines.append(r["line"])
res["16 no evidence, no change"] = r["uses"] == [] and "no clear pattern" in r["line"]
opened = []; real_open = builtins.open
def spy(p, *k, **kw):
    if str(p).startswith(pics): opened.append(p)
    return real_open(p, *k, **kw)
builtins.open = spy
try: seen = m.look(5, roots=[home])
finally: builtins.open = real_open
res["17 the look never opens a file, it counts them"] = not opened and seen["tally"]["photos"]["files"] == 30
u = m.infer(seen)
res["18 evidence too thin: no use is guessed"] = u == []
bad = [l for l in lines if l and not m.plain(l)]
res["19 every line people read is plain"] = not bad and all(lines)
n = sum(bool(v) for v in res.values()); print(json.dumps({"score": n, "of": len(res), "checks": res, "bad_lines": bad}, indent=1)); sys.exit(0 if n == len(res) else 1)
