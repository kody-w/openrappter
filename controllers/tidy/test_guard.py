"""The disk guard learns quietly, then only tells; when it cannot look it lets things through and says so."""
import importlib.util, json, os, sys, tempfile
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
s = importlib.util.spec_from_file_location("tg", os.path.join(HERE, "tidy_agent.py")); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
m.GUARD = os.path.join(tempfile.mkdtemp(), "guard.json")
r = [m.guard(100) for _ in range(3)]
assert all(x["state"] == "learning" and x["acts"] is False for x in r), r
assert m.guard(99)["state"] == "quiet"
n = m.guard(50); assert n["state"] == "notify" and n["acts"] is False and "changed nothing" in n["line"], n
d = m.guard("not a number"); assert d["state"] == "degraded" and d["ok"] is True and "nothing is blocked" in d["line"], d
print("ok")
