"""In a test home tidy is fail-closed: it never looks at or touches anything outside that home (shared temp, Recycle Bin)."""
import importlib.util, os, sys, tempfile, time
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="bound-home-"); os.environ["HOME"] = home; os.environ["USERPROFILE"] = home
os.environ.pop("OPENRAPPTER_TIDY_ROOT", None); os.environ.pop("OPENRAPPTER_TIDY_TEMP", None)
s = importlib.util.spec_from_file_location("hb", os.path.join(HERE, "lungs.py")); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
m.OFFERS = os.path.join(home, "offers.json"); m.CHAIN = os.path.join(home, "chain.jsonl")
assert m.home_bound(), "a temp folder home is a test home"
assert all(m.inside_home(c[1]) for c in m._candidates()), [c[1] for c in m._candidates()]
assert all(m.inside_home(t) for t in m._leftover_temps()), m._leftover_temps()
assert not any(c[0] == "recycle" for c in m._candidates())
outside = tempfile.mkdtemp(prefix="outside-"); f = os.path.join(outside, "x.bin"); open(f, "wb").write(b"\0" * 10)
m._items = lambda kind, path, days: [f]            # even if a list ever named something outside, clear refuses it
import json; json.dump({"at": time.time(), "offers": [{"what": "old-temp", "words": "x", "bytes": 10}]}, open(m.OFFERS, "w"))
m._candidates = lambda: [("old-temp", home, "x", 7)]
m.clear("old-temp", "yes")
assert os.path.exists(f), "a file outside the test home is never touched"
print("ok")
