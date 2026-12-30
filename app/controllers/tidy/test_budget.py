"""The budget: heavy work backs off with one plain line on a tight disk, over its own share, and says its footprint."""
import importlib.util, json, os, sys, tempfile
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="budget-home-"); os.environ["HOME"] = home; os.environ["USERPROFILE"] = home
s = importlib.util.spec_from_file_location("tb", os.path.join(HERE, "budget.py")); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
erg_s = importlib.util.spec_from_file_location("eb", os.path.join(HERE, "..", "teach", "ergonomics.py")); e = importlib.util.module_from_spec(erg_s); erg_s.loader.exec_module(e)
os.makedirs(m.oh()); open(m.oh("x.bin"), "wb").write(b"\0" * 3_000_000)
assert m.footprint_line().startswith("I use 3.0 megabytes of your disk."), m.footprint_line()
os.environ["OPENRAPPTER_FAKE_FREE_GB"] = "2"; r = m.may_do_heavy("that"); assert r and "2 gigabytes free" in r and e.check(r)["ok"], r
os.environ["OPENRAPPTER_FAKE_FREE_GB"] = "100"; assert m.may_do_heavy() is None
json.dump({"disk_budget_gb": 0.001}, open(m.oh("caps.json"), "w")); r = m.may_do_heavy("that"); assert r and "my limit" in r and e.check(r)["ok"], r
assert e.check(m.footprint_line())["ok"] and e.check(r)["ok"]
json.dump({"disk_budget_gb": 999}, open(m.oh("caps.json"), "w")); assert m.limits()["disk_budget_gb"] == 3.0, "settings can only tighten"
print("ok")
