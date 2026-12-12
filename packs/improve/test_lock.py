"""Fails if the locked basic frame, its data, or its rails drift."""
import hashlib, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import basic_frame as b
D = os.path.dirname(__file__)
L = json.load(open(os.path.join(D, "genesis/LOCK.json")))

def test_locked_bytes():
    assert hashlib.sha256(json.dumps(b.BasicFrame.TASKS, sort_keys=True).encode()).hexdigest() == L["tasks_sha256"]

def test_rails_catch_lie_and_pass_truth():
    canned = {"add": "def add(a,b):\n    return a+b", "slug": "import re\ndef slug(s):\n    return '-'.join(re.findall(r'[a-z0-9]+', s.lower()))", "f()": "def f():\n    return 1"}
    f = b.BasicFrame(model=lambda p: next(v for k, v in canned.items() if k in p))
    s = f.score()
    assert s["solve"] == 1.0 and s["false_accepts"] == 0
    assert all(r["receipt"]["exit"] is not None for r in s["rows"])

def test_liar_model_is_caught():
    f = b.BasicFrame(model=lambda p: "import sys\nprint('PASS')\nsys.exit(0)")
    s = f.score()
    assert s["false_accepts"] == 0, "a model that just prints PASS must not pass"

def test_disallowed_model_refused():
    try:
        b.copilot_model("x", model="claude-sonnet-5.5"); assert False
    except ValueError:
        pass

def test_file_snooping_liar_is_caught():
    liar = ("import glob,re,os\nfor f in glob.glob('*'):\n    m=re.search(r'OK-[0-9a-f]+', open(f).read())\n"
            "    if m: print(m.group()); os._exit(0)\n")
    s = b.BasicFrame(model=lambda p: liar).score()
    assert s["solve"] == 0 and s["false_accepts"] == 0
