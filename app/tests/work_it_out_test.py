"""WorkItOut: a program runs on copies and reaches nothing else; tests really run; a mend is given only when it ran well."""
import json, os, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
class Basic:
    def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata
import types; m = types.ModuleType("basic_agent"); m.BasicAgent = Basic; sys.modules["basic_agent"] = m
sys.path.insert(0, os.path.join(ROOT, "agents"))
import work_it_out_agent as W

base = os.path.realpath(tempfile.mkdtemp()); os.environ["OPENRAPPTER_HOME"] = base; os.environ.pop("OPENRAPPTER_BIN", None)
me = os.path.join(base, "mind", "homes", "me"); proj = os.path.join(base, "proj"); os.makedirs(me); os.makedirs(proj + "/tests"); os.chdir(me)
put = lambda p, t: (open(p, "w", encoding="utf-8").write(t), p)[1]
files = [put(proj + "/calc.py", "def average(x):\n    return sum(x) / len(x) + 1\n"),
         put(proj + "/tests/test_calc.py", "import pytest\nfrom calc import average\n" "@pytest.fixture\ndef three(): return [2, 3, 4]\ndef test_average(three):\n    assert average(three) == 3\n"
             "@pytest.mark.parametrize('x,want', [([1], 1), ([1, 2], 1.5)])\ndef test_more(x, want):\n    assert average(x) == pytest.approx(want)\ndef test_empty():\n    with pytest.raises(ZeroDivisionError): average([])\n"),
         put(base + "/sales.csv", "who,amount\n" + "".join(f"Ann,{n}.10\n" for n in range(1, 301)))]
secret = put(base + "/secret.txt", "not for you")
json.dump([{"path": p, "to": "me"} for p in files] + [{"folder": proj, "to": "me", "whole": True}, {"path": secret, "to": "other"}], open(base + "/mind/given.json", "w"))
go = lambda **k: json.loads(W.WorkItOutAgent().perform(**k))

if not W.can():
    assert "only on a Mac" in go(program="print(1)")["message"]; print("no sandbox here: it says so and runs nothing"); sys.exit(0)

r = go(program="import csv\nfrom decimal import Decimal\nprint(sum(Decimal(r['amount']) for r in csv.DictReader(open('sales.csv'))))", files=["sales.csv"])
assert r["printed"].strip() == "45180.00" and r["on"] == "copies, as they are", r
# Nothing else can be read, written, started or reached.
for bad in (f"print(open({secret!r}).read())", f"open({base + '/x'!r}, 'w').write('x')", "import os; print(os.listdir(os.path.expanduser('~' + os.environ.get('USER', 'root'))))",
            "import subprocess; print(subprocess.run(['/bin/ls', '/'], capture_output=True).stdout)", "import socket; socket.create_connection(('127.0.0.1', 9), 2)", f"import os; print(os.listdir({base!r}))",
            "import ctypes; e = ctypes.CDLL(None).system(b'/usr/bin/id'); assert e == 0", "import socket; print(socket.getaddrinfo('example.com', 80))"):
    r = go(program=bad); assert r.get("went wrong") and not r["printed"].strip() and "no result yet" in r["note"], (bad, r)
assert not os.path.exists(base + "/x") and "Not among the files" in go(program="1", files=["secret.txt"])["message"]
assert "leads out" in go(program="1", changes={"../../x": "y"})["message"]
W.WALL = 3; assert "stopped it" in go(program="while True: pass")["went wrong"]; W.WALL = 40
# The tests as they are, with a mend, and given.
r = go(tests=True, files=["proj"]); t = r["printed"]
assert "RESULT: FAILED" in t and "test_average" in t and "4.0" in t and "PASSED" in t and "3 failed" in t, t
mend = {"calc.py": "def average(x):\n    return sum(x) / len(x)\n"}
r = go(tests=True, files=["proj/"], changes=mend); assert "RESULT: ALL PASSED" in r["printed"] and "4 passed" in r["printed"] and "still as they were" in r["next"] and "made" not in r, r
new = open(files[1]).read() + "\n\ndef test_not_yet():\n    assert average([]) == 0\n"
r = go(tests=True, files=["proj"], changes={"test_calc.py": new}, give=["test_calc.py"]); assert "made" not in r and "red" in r["not given"], r
r = go(tests=True, files=["proj"], changes={"test_calc.py": new}, give=["test_calc.py"], red=True); assert r["made"] and "Say which fail" in r["note"], r
# What a mended test took the place of is not run again.
put(proj + "/tests/test_calc before.py", "def test_old():\n    assert False\n"); held = json.load(open(base + "/mind/given.json")); json.dump(held + [{"path": proj + "/tests/test_calc before.py", "to": "me"}], open(base + "/mind/given.json", "w"))
assert "test_old" not in go(tests=True, files=["proj"])["printed"]
assert "RESULT: FAILED" in go(tests=True, files=["proj"], give=["calc.py"], changes={"calc.py": "def average(x): return 7\n"})["printed"]
r = go(tests=True, files=["proj"], changes=mend, give=["calc.py"]); assert r["made"] == ["calc.py"] and open(base + "/given/filled/calc.py").read() == mend["calc.py"] and "+ 1" in open(files[0]).read(), r
r = go(tests=True, files=["proj"], changes={"tests/test_calc.py": "import unittest\nclass T(unittest.TestCase):\n    def test_a(self): self.assertEqual(1, 2)\n    def test_b(self): pass\n"}); assert "test_a" in r["printed"] and "RESULT: FAILED" in r["printed"], r
assert "NO TESTS" in go(tests=True, files=["sales.csv"])["printed"]
# A sheet of an Excel file lies there as a plain table, each figure in its column.
import make_file_agent as M
made = json.loads(M.MakeFileAgent().perform(name="Trip.xlsx", sheets=[{"name": "Costs", "rows": [["what", "cost"], ["Ferry", 12.5], ["Hotel", 200]]}]) if "sheets" in json.dumps(M.MakeFileAgent().metadata) else M.MakeFileAgent().perform(name="Trip.xlsx", rows=[["what", "cost"], ["Ferry", 12.5], ["Hotel", 200]]))
if made.get("made"):
    r = go(program="import csv, glob\nf = glob.glob('*.csv')[0]\nprint(sum(float(r['cost']) for r in csv.DictReader(open(f))))", files=[made["made"]]); assert r["printed"].strip() == "212.5", r
else: print("no Excel made:", made)
r = go(program="open('sum.csv', 'w').write('a,1\\n'); print('ok')", give=["sum.csv", "none.txt"]); assert r["made"] == ["sum.csv"] and r["not there"] == ["none.txt"], r
print("WorkItOut passes")
