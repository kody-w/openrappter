"""The ability that presses a button, with a window that is only written down and hands that only say so. Run by tests/one_mind.rs."""
import json
import os
import sys
import tempfile
import types

sys.dont_write_bytecode = True
base = types.ModuleType("basic_agent")
base.BasicAgent = type("BasicAgent", (), {"__init__": lambda self, name=None, metadata=None: None})
sys.modules["basic_agent"] = base
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "agents"))
import press_button_agent as P  # noqa: E402

things = [{"name": n, "kind": "button", "x": 100 * i, "y": 560, "w": 40, "h": 30, "on": n != "Export"} for i, n in enumerate(["Next page", "Pay", "Export"])]
window = {"app": "Shop", "pid": 1, "window": 2, "x": 0, "y": 0, "w": 800, "h": 600, "title": "Dear diary", "picked": ["Invoice 12"], "menus": [], "things": things}
f = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
json.dump(window, f)
f.close()
os.environ.update(OPENRAPPTER_WINDOW_FAKE=f.name, OPENRAPPTER_NO_SIDE_EFFECTS="1")
a = P.PressButtonAgent()
os.environ.pop("OPENRAPPTER_HERE", None)
for here in ("", "0"):
    os.environ["OPENRAPPTER_HERE"] = here
    said = json.loads(a.perform(names=["Next page"]))
    assert said["status"] == "error" and "Nothing was pressed" in said["message"], ("nobody sits here", said)
os.environ["OPENRAPPTER_HERE"] = "1"
said = json.loads(a.perform(names='["next page"]', times="3"))
assert said["pressed"] == 1 and said["of"] == 3 and "didn't press again" in said["stopped"], said
said = json.loads(a.perform(names="Pay", times=9))
assert said["asked"] is True and "pressed" not in said and "diary" not in json.dumps(said) and "Invoice" not in json.dumps(said), said
assert "greyed out" in json.loads(a.perform(names="Export"))["message"]
assert json.loads(a.perform(names="Subscribe"))["none"] is True
assert json.loads(a.perform(names=[]))["status"] == "error"
os.unlink(f.name)
print("ok")
