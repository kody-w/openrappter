"""Find checks in a home of their own. Prints N of M; exits 1 unless all pass."""
import importlib.util, json, os, sys, tempfile
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="find-home-"); os.environ["HOME"] = home; os.environ["USERPROFILE"] = home
def load(n, p):
    s = importlib.util.spec_from_file_location(n, p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
os.makedirs(os.path.join(home, ".claude")); os.makedirs(os.path.join(home, ".codex"))
m = load("find_t", os.path.join(HERE, "find_agent.py")); erg = load("erg_f", os.path.join(HERE, "..", "teach", "ergonomics.py"))
a = m.FindAgent(); res = {}; lines = []
def keep(r): lines.append(r.get("line", "")); return r
r = keep(a.perform("scan")); names = [f["name"] for f in r["found"]]
res["1 scan finds the assistants that are here"] = "Claude" in names and "Codex" in names and "Claude" in r["line"]
r = keep(a.perform("take_in"))
res["2 take_in makes each one a controller"] = {"claude-code", "codex"} <= set(r["made"])
sh = m._shelf()[0].ControllerShelfAgent(); chk = json.loads(sh.perform(action="shape_check"))
res["3 they have the standard shape"] = chk["same_shape"]
res["4 a second take_in never overwrites"] = keep(a.perform("take_in"))["made"] == []
r = keep(a.perform("register"))
res["5 register needs a yes"] = r["state"] == "needs_yes" and not os.path.exists(os.path.join(home, ".claude", "skills"))
r = keep(a.perform("register", yes="yes"))
res["6 with a yes Claude learns where the controllers are"] = "Claude" in r["told"] and os.path.isfile(os.path.join(home, ".claude", "skills", "openrappter-controllers", "SKILL.md"))
res["7 it reads no secrets"] = "token" not in json.dumps(a.perform("scan")).lower()
bad = [l for l in lines if l and not erg.check(l)["ok"]]
res["8 every line people read is plain"] = not bad and all(lines)
n = sum(bool(v) for v in res.values()); print(json.dumps({"score": n, "of": len(res), "checks": res, "bad_lines": bad}, indent=1)); sys.exit(0 if n == len(res) else 1)
