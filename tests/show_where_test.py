"""The ability that shows where a button is, with a window that is only written down. Run by tests/one_mind.rs."""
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
import show_where_agent as S  # noqa: E402

window = {"app": "Player", "pid": 1, "window": 2, "x": 0, "y": 0, "w": 800, "h": 600, "menus": [], "things": [
    {"name": "Subtitles", "kind": "button", "x": 700, "y": 560, "w": 40, "h": 30, "on": True},
    {"name": "Dear diary", "kind": "words", "x": 10, "y": 10, "w": 200, "h": 30, "on": True}]}
f = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
json.dump(window, f)
f.close()
os.environ.update(OPENRAPPTER_WINDOW_FAKE=f.name, OPENRAPPTER_NO_SIDE_EFFECTS="1")
a = S.ShowWhereAgent()
said = json.loads(a.perform(names=["Captions", "Subtitles"]))
assert said["status"] == "success" and said["marked"] is True and said["place"] == "bottom right", said
assert json.loads(a.perform(names='["subtitles"]'))["marked"] is True, "a list written as words"
said = json.loads(a.perform(names="Export"))
assert said["none"] is True and said["there"] == ["Subtitles"] and "diary" not in json.dumps(said), said
assert json.loads(a.perform(names=[]))["status"] == "error"
os.unlink(f.name)
print("ok")
