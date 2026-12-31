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
os.makedirs(os.path.join(home, ".config", "gh"), exist_ok=True)
open(os.path.join(home, ".config", "gh", "hosts.yml"), "w").write("github.com:\n    user: someone\n    oauth_token: gho_SECRET000\n")
json.dump({"oauthAccount": {"emailAddress": "a@example.com"}}, open(os.path.join(home, ".claude.json"), "w"))
r = keep(a.perform("accounts")); o = json.dumps(r) + "".join(open(os.path.join(dp, f)).read() for dp, _, fs in os.walk(os.path.join(home, ".openrappter", "accounts")) for f in fs)
res["7b sign-ins already here are found by name (email masked), no token read out or copied"] = "someone" in o and "a@example.com" not in r["line"] and "\u2026@example.com" in r["line"] and "SECRET" not in o and not r["needs_sign_in"]
res["7 it reads no secrets"] = "token" not in json.dumps(a.perform("scan")).lower()
class Tags:
    def __init__(self, models): self.body = json.dumps({"models": models})
    def read(self, *_): return self.body.encode()
real, helper = m.urllib.request.urlopen, lambda: [x["name"] for x in m.signed_in() if x["tool"] == "ollama" and x.get("helper")]
cloud = [{"name": "gpt-oss:120b-cloud", "size": 380}, {"name": "qwen3.5:cloud", "size": 390}]
m.urllib.request.urlopen = lambda *_, **__: Tags(cloud + [{"name": "big:70b", "size": 37e9}])
alone = helper(); m.urllib.request.urlopen = lambda *_, **__: Tags(cloud + [{"name": "qwen3:4b", "size": 2.5e9}])
res["7c a model of a cloud is no helper on this computer"] = alone == [] and helper() == ["qwen3:4b"]
m.urllib.request.urlopen = real
bad = [l for l in lines if l and not erg.check(l)["ok"]]
res["8 every line people read is plain"] = not bad and all(lines)
n = sum(bool(v) for v in res.values()); print(json.dumps({"score": n, "of": len(res), "checks": res, "bad_lines": bad}, indent=1)); sys.exit(0 if n == len(res) else 1)
