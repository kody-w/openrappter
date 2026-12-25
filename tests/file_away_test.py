"""FileAway looks at every photo of a folder itself, sheet by sheet: none is left out in silence, and what is missing is asked for once more.
    python3 tests/file_away_test.py
"""
import json, os, sys, types
sys.dont_write_bytecode = True
base = types.ModuleType("basic_agent"); base.BasicAgent = type("BasicAgent", (), {"__init__": lambda self, name=None, metadata=None: None})
sys.modules["basic_agent"] = base
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "agents"))
import file_away_agent as F

files, papers, asked, handed = ["/p/%d.jpg" % n for n in range(30)], [], [], []
def run(argv, input=None, **more):
    out = {}
    if argv[1] == "--photos-in": assert argv[2:] == ["Lake", "*", "all"], argv; out = {"files": [[f, "Pictures"] for f in files] + [[f, "Papers"] for f in papers], "more": 0}
    if argv[1] == "--overview": sheet = json.loads(input); open(argv[2], "w").write(json.dumps(sheet))
    if argv[1] == "--file-away": handed.append(json.loads(input)); out = {"asked": len(handed[-1]["names"])}
    return types.SimpleNamespace(returncode=0, stdout=json.dumps(out).encode())
F.subprocess.run, F.program = run, lambda: "me"

def look(words, jpeg):
    sheet = json.loads(F.base64.b64decode(jpeg)); asked.append(len(sheet))
    assert "the grey cat is Miro" in words and all("/p/" not in w for w in [words]) and [n for _, n in sheet] == [str(i + 1) for i in range(len(sheet))]
    few = {n: "Photo of %s" % path[3:-4] for path, n in sheet if path != "/p/29.jpg" and not (path == "/p/5.jpg" and len(sheet) > 1)}
    return "Here: " + json.dumps(few)
one = F.FileAwayAgent(); one.look_at, one.read_out = look, lambda words, texts: ("{}", {})
said = json.loads(one.perform(folder="Lake", by="names", about="the grey cat is Miro"))
assert said["status"] == "success" and said["looked at"] == 29 and [n for n, _ in said["no name yet"]["which, and why"]] == ["29.jpg"], said
assert ["/p/5.jpg", "Photo of 5", False] in handed[0]["names"] and handed[0]["day"] == "before", handed
assert sorted(asked) == [1, 1, 6, 12, 12], asked

def private(words, jpeg): raise RuntimeError("Something in this talk is private, so no picture leaves this computer.")
one.look_at = private
assert "private" in json.loads(one.perform(folder="Lake", by="names"))["message"] and len(handed) == 1

# Papers by their words, and a photo that shows a paper too; a private one stays, a broken one is named.
files[:], papers[:] = ["/p/cat.jpg", "/p/bill.jpg"], ["/p/a.pdf", "/p/doctor.pdf", "/p/broken.pdf"]
one.look_at = lambda words, jpeg: json.dumps({"1": "Cat", "2": "Paper"})
one.words_in = lambda path: (None, "It is damaged.") if "broken" in path else ("Words of " + path, None)
def read_out(words, texts):
    assert "sender first" in words and len(texts) == 3, texts
    return json.dumps({n: "River Water [ACCOUNT_1] - Bill - 2027-01-0" + n for n, t in texts.items() if "doctor" not in t}), {n: "it is about somebody's health" for n, t in texts.items() if "doctor" in t}
one.read_out = read_out
said = json.loads(one.perform(folder="Lake", by="names", about="sender first"))
assert handed[-1]["names"][0] == ["/p/cat.jpg", "Cat", False] and {n[0] for n in handed[-1]["names"][1:]} == {"/p/bill.jpg", "/p/a.pdf"} and all(n[2] and "ACCOUNT" not in n[1] for n in handed[-1]["names"][1:]), handed[-1]
assert dict(said["no name yet"]["which, and why"]) == {"doctor.pdf": "It stays on this computer: it is about somebody's health", "broken.pdf": "It is damaged."}, said
# A file it made goes into their folder when they said so: handed on by name, never a list of moves beside it.
real, put = F.subprocess.run, []
def hands(argv, **more): put.append(json.loads(argv[2])); return types.SimpleNamespace(returncode=0, stdout=b'{"put there": []}')
F.subprocess.run = hands
for given in (["Plan.docx"], '["Plan.docx"]', "Plan.docx"): assert json.loads(one.perform(keep=given, into="Bakery"))["status"] == "success" and put[-1] == {"keep": ["Plan.docx"], "into": "Bakery"}, put
one.perform(moves=[{"file": "a.pdf", "name": "b"}]); assert put[-1] == [{"file": "a.pdf", "name": "b", "folder": ""}], put
F.subprocess.run = real
one.look_at = None
assert json.loads(one.perform(folder="Lake", by="names"))["status"] == "error"
print("ok")
