"""Every OpenRappter builds its controllers the same way. Run with HOME set to a throwaway folder."""
import importlib.util, json, os, sys
sys.dont_write_bytecode = True
here = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, here)
s = importlib.util.spec_from_file_location("shelf_t", os.path.join(here, "agents", "controller_shelf_agent.py"))
m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
a = m.ControllerShelfAgent(); c = lambda **k: json.loads(a.perform(**k))
home = os.path.join(os.path.expanduser("~"), ".openrappter", "controllers")
assert c(action="new", name="sample-one", line="Says hello the standard way.")["ok"]
p = os.path.join(home, "sample-one")
for f in ["controller.json", "chain.jsonl", "index.html", "tests.json", "sample_one_agent.py"]: assert os.path.exists(os.path.join(p, f)), f
assert os.listdir(os.path.join(p, "proof"))
assert "sample-one" in json.load(open(os.path.join(home, "registry.json"), encoding="utf-8"))["controllers"]
assert not c(action="new", name="sample-one", line="other")["ok"]
assert not c(action="new", name="Bad Name", line="x")["ok"]
os.makedirs(os.path.join(p, "2"))
assert c(action="resolve", text="sample-one")["ok"] and c(action="resolve", text="sample-one 2")["run"] == 2
assert c(action="resolve", text="sample-one @v1")["version"] == 1
assert not c(action="resolve", text="sample-one 9")["ok"] and not c(action="resolve", text="nope")["ok"]
assert "sample-one" in json.dumps(c(action="find", text="say hello the standard way"))
assert c(action="shape_check")["same_shape"]
os.remove(os.path.join(p, "index.html"))
assert c(action="shape_check")["missing"] == {"sample-one": ["index.html"]}
print("ok")
