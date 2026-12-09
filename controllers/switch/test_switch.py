"""Switch checks with stand-ins for every outside answer. Prints N of M; exits 1 unless all pass."""
import importlib.util, json, os, sys, tempfile
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="switch-home-"); os.environ["HOME"] = home; os.environ["USERPROFILE"] = home
def load(n, p):
    s = importlib.util.spec_from_file_location(n, p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
m = load("sw_t", os.path.join(HERE, "switch_agent.py")); m.CHOICE = os.path.join(home, "choice.json")
erg = load("erg_sw", os.path.join(HERE, "..", "teach", "ergonomics.py"))
a = m.SwitchAgent(); res = {}; lines = []
def keep(r): lines.append(r.get("line", "")); return r
m.here = lambda: {"copilot": True, "claude": False, "on-device": True}
res["1 Copilot answers first by default"] = keep(a.perform("which"))["assistant"] == "copilot"
res["2 picking one that is not here is refused"] = keep(a.perform("pick", assistant="claude"))["state"] == "not_here"
m._usage = lambda: (40.0, "free_limited_copilot")
res["3 Free plan: no switching between Copilot's helpers"] = keep(a.perform("pick", assistant="copilot", copilot_helper="x"))["state"] == "free_plan"
m.ASK.update({"copilot": lambda t: "from copilot", "on-device": lambda t: "from this computer"})
r = keep(a.perform("ask", text="hi"))
res["4 asks go to the chosen one"] = r["answered_by"] == "copilot" and not r["fell_back"]
m._usage = lambda: (100.0, "free_limited_copilot")
r = keep(a.perform("ask", text="hi"))
res["5 free help used up: it falls back to this computer on its own"] = r["answered_by"] == "on-device" and r["fell_back"] and "ran out" in r["line"]
r = keep(a.perform("ask", text="hi", on_device=True)); res["5b on_device sends it straight to this computer"] = r["answered_by"] == "on-device" and not r["fell_back"]
m._usage = lambda: (50.0, ""); m.ASK["copilot"] = lambda t: "Sorry, you have exceeded your quota."
r = keep(a.perform("ask", text="hi"))
res["6 a limit reply also falls back, and the line says why truthfully"] = r["answered_by"] == "on-device" and "did not answer" in r["line"]
r = keep(a.perform("pick", assistant="on-device"))
res["7 pick sticks"] = r["ok"] and a.perform("which")["assistant"] == "on-device"
bad = [l for l in lines if l and not erg.check(l)["ok"]]
res["8 every line people read is plain"] = not bad and all(lines)
n = sum(bool(v) for v in res.values()); print(json.dumps({"score": n, "of": len(res), "checks": res, "bad_lines": bad}, indent=1)); sys.exit(0 if n == len(res) else 1)
