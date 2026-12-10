"""Judge-style checks for the kaleidoscope that comes with every OpenRappter. HOME must already hold a first start.
Prints N of M; exits 1 unless all pass. No model, no browser driver, no network."""
import importlib.util, json, os, sys, tempfile
sys.dont_write_bytecode = True
os.environ.pop("OPENRAPPTER_MIND", None); os.environ["OPENRAPPTER_OWN_PORT"] = "1"; os.environ["OPENRAPPTER_NO_BROWSER"] = "1"
here = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, here)
def load(name, path):
    s = importlib.util.spec_from_file_location(name, path); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
home = os.path.join(os.path.expanduser("~"), ".openrappter", "controllers"); k = os.path.join(home, "kaleidoscope"); res = {}
shelf = load("shelf_k", os.path.join(here, "agents", "controller_shelf_agent.py")).ControllerShelfAgent()
c = lambda **a: json.loads(shelf.perform(**a))
res["1 first start lays down the kaleidoscope"] = os.path.isfile(os.path.join(k, "kaleidoscope_agent.py"))
res["2 it has the standard shape"] = c(action="shape_check")["missing"].get("kaleidoscope") is None and os.path.isdir(k)
reg = json.load(open(os.path.join(home, "registry.json"), encoding="utf-8"))["controllers"]
res["3 the registry lists it"] = "kaleidoscope" in reg
r1, r4 = c(action="resolve", text="kaleidoscope"), c(action="resolve", text="kaleidoscope 4")
res["4 'kaleidoscope' and 'kaleidoscope 4' resolve"] = r1.get("ok") and r4.get("run") == 4 and os.path.isfile(r4.get("page", ""))
ka = load("kal", os.path.join(k, "kaleidoscope_agent.py")).KaleidoscopeAgent()
g = ka.perform("gallery")
res["5 gallery plays shipped pictures with no model or browser driver"] = g["ok"] and len(g["generations"]) >= 1 and os.path.isfile(g["page"])
res["6 the chain of frames is whole"] = ka.perform("check")["chain_ok"]
run = ka.perform("run")
res["7 run with no mind says so plainly, never crashes"] = run["ok"] is False and "mind" in run["why"]
d = tempfile.mkdtemp(); open(os.path.join(d, "index.html"), "w").write("<p>x</p>")
j = load("kal2", os.path.join(k, "kaleidoscope_agent.py")).judge(d)
res["8 no browser: kept as not judged yet"] = j["status"] == "not judged yet"
res["9 the shelf finds it"] = "kaleidoscope" in json.dumps(c(action="find", text="make a kaleidoscope picture")).lower()
words = open(os.path.join(k, "index.html"), encoding="utf-8").read() + open(os.path.join(k, "controller.json"), encoding="utf-8").read()
res["10 no owner names or private paths"] = not any(w in (words + open(os.path.join(k, "chain.jsonl"), encoding="utf-8").read()).lower() for w in ["kody", "/users/", "wildfeuer", "/tmp/"])
n = sum(bool(v) for v in res.values()); print(json.dumps({"score": n, "of": len(res), "checks": res}, indent=1)); sys.exit(0 if n == len(res) else 1)
