"""TakeBack shows what was done and takes nothing back by itself; only a learned ability goes at once, when that is asked for."""
import json, os, sys, tempfile, types
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "agents"))
_b = types.ModuleType("basic_agent"); _b.BasicAgent = type("BasicAgent", (), {"__init__": lambda s, name=None, metadata=None: None}); sys.modules["basic_agent"] = _b
d = tempfile.mkdtemp(); real = os.environ["OPENRAPPTER_BIN"]
import take_back_agent as T
os.environ.update(HOME=d, USERPROFILE=d, OPENRAPPTER_HOME=os.path.join(d, "home"))
os.makedirs(os.path.join(d, "home", "mind")); a = T.TakeBackAgent()
r = json.loads(a.perform()); assert r["status"] == "success" and r["did"] == [] and "Nothing in that time" in r["message"], r
os.makedirs(os.path.join(d, "home", "given", "filled")); open(os.path.join(d, "home", "given", "filled", "Letter.docx"), "w").write("x")
r = json.loads(a.perform(days="3")); assert r["days"] == 3 and r["did"][0]["what"] == "Made: Letter.docx" and r["did"][0]["can be taken back"] is False and "Nothing is taken back yet" in r["message"], r
r = json.loads(a.perform(kept=True)); assert [(k["key"], k["at"]) for k in r["kept"]] == [("made", os.path.join("~/home", "given", "filled"))] and len(r["what leaves this computer"]) == 4, r
os.environ["OPENRAPPTER_BIN"] = os.path.join(d, "nothing"); assert json.loads(a.perform(kept=True))["status"] == "error"; assert json.loads(a.perform())["status"] == "error"
os.environ["OPENRAPPTER_BIN"] = real
root = os.path.join(d, "m"); os.makedirs(os.path.join(root, "agents")); T.__file__ = os.path.join(root, "agents", "take_back_agent.py")
open(os.path.join(root, "learned.json"), "w").write(json.dumps([{"n": 4, "state": "new", "files": [{"name": "Tides"}]}]))
r = json.loads(a.perform(ability=True)); assert "Taken back: Tides" in r["message"] and open(os.path.join(root, "take-back")).read() == "4", r
print("what it did is shown, and only a learned ability goes at once, all right")
