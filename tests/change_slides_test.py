"""ChangeFile on a presentation: words, lines, rows and whole slides; of a slide taken out nothing stays in the file. And slides from nothing.
    python3 tests/change_slides_test.py
"""
import json, os, posixpath, re, sys, tempfile, types, zipfile
import xml.etree.ElementTree as ET
sys.dont_write_bytecode = True
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(os.path.dirname(here), "agents"), here]
_b = types.ModuleType("basic_agent"); _b.BasicAgent = type("BasicAgent", (), {"__init__": lambda s, name=None, metadata=None: None}); sys.modules["basic_agent"] = _b
root = os.path.realpath(tempfile.mkdtemp()); os.environ["OPENRAPPTER_HOME"] = root
at = os.path.join(root, "mind", "homes", "me"); os.makedirs(at); os.chdir(at)
import change_file_agent as C, read_file_agent as R, deck_fixture
R.home = lambda: at
lies = os.path.join(root, "given", "filled"); mine = os.path.join(root, "Party.pptx"); deck_fixture.make(mine)
json.dump([{"path": mine, "to": "me", "at": 1}], open(os.path.join(root, "mind", "given.json"), "w"))
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"

def sound(z):
    """Every link leads somewhere, every part has its kind, every number stands once."""
    names = set(z.namelist()); assert len(names) == len(z.namelist()) and z.testzip() is None
    kinds = [e.get("PartName")[1:] for e in ET.fromstring(z.read("[Content_Types].xml")) if e.tag.endswith("Override")]
    assert set(kinds) <= names and len(kinds) == len(set(kinds)), kinds
    for n in names:
        if n.endswith((".xml", ".rels")): ET.fromstring(z.read(n))
        if n.endswith(".rels"):
            of = posixpath.join(posixpath.dirname(posixpath.dirname(n)), posixpath.basename(n)[:-5])
            assert n == "_rels/.rels" or of in names, n
            ids = [r.get("Id") for r in ET.fromstring(z.read(n))]; assert len(ids) == len(set(ids))
            for r in ET.fromstring(z.read(n)): assert posixpath.normpath(posixpath.join(posixpath.dirname(of), r.get("Target"))) in names, (n, r.get("Target"))
            if n != "_rels/.rels": assert {v for e in ET.fromstring(z.read(of)).iter() for k, v in e.attrib.items() if k.startswith(REL)} <= set(ids), n
    top = ET.fromstring(z.read("ppt/presentation.xml")); of = lambda tag: [e.get("id") for e in top.iter() if e.tag.endswith(tag)]
    shown, filed = [e.get("id") for e in top.iter() if e.tag.endswith("main}sldId") and e.get(REL + "id")], [e.get("id") for e in top.iter() if e.tag.endswith("2010/main}sldId")]
    assert len(set(shown)) == len(shown) and (shown == filed or not filed), (shown, filed)

def change(*changes):
    was = open(mine, "rb").read(); r = json.loads(C.ChangeFileAgent().perform(file="Party.pptx", changes=list(changes))); assert open(mine, "rb").read() == was
    if r["status"] == "error": return r["message"], None
    z = zipfile.ZipFile(os.path.join(lies, r["made"])); sound(z)
    return [s.split("\n")[1:] for s in R.slides(z).split("\n\n")], z

sound(zipfile.ZipFile(mine))
start = [s.split("\n")[1:] for s in R.slides(zipfile.ZipFile(mine)).split("\n\n")]
assert [s[0] for s in start] == ["Garden party on May 3", "Who brings what", "The money", "What is next"], "in the order they are shown"

# Words: the look stays, one slide only when it is said, and a day that sets itself does not come back.
s, z = change({"find": "May 3", "replace": "May 10"}, {"find": "10/1/2026", "replace": "May 1, 2026"}, {"find": "Bob", "replace": "Rob", "slide": 2})
x = z.read("ppt/slides/slide3.xml").decode()
assert s[0][0] == "Garden party on May 10" and re.search(r'b="1"><a:solidFill><a:srgbClr val="C0392B"/></a:solidFill></a:rPr><a:t>May 10<', x) and "datetime1" not in x and 'type="slidenum"' in x and "May 1, 2026" in x
assert "Ask Bob about the grill" in s[3] and "Rob" in " ".join(s[1]) and "Bob" not in " ".join(s[1])
assert "3 times" in change({"find": "Bob", "replace": "Rob"})[0]

# Lines: under one, under the title, out.
s, z = change({"after": "At Ann's, from 4 to 8", "add": "Rain or shine\nDogs welcome"}, {"after": "What is next", "add": "First: the date"}, {"remove": "Bring a chair"})
assert s[0][:5] == ["Garden party on May 3", "At Ann's, from 4 to 8", "Rain or shine", "Dogs welcome", "Think of the money"] and s[3][:2] == ["What is next", "First: the date"] and "Bring a chair" not in s[0], s
s, z = change({"after": "Think of the money", "add": "And smile"})
assert z.read("ppt/slides/slide3.xml").decode().count("hlinkClick") == 1, "a new line is no link"

# Rows of a table: in and out, each with its own number, and the frame grows.
s, z = change({"after": "Bob | Bread", "add": [["Cy", "Wine"], ["Di", "Ice"]]}, {"find": "Ann | Salad", "replace": "Ann | Two salads"}, {"remove": "Who | Brings"})
x = z.read("ppt/slides/slide1.xml").decode()
assert s[1][:9] == ["Who brings what", "Ann", "Two salads", "Bob", "Bread", "Cy", "Wine", "Di", "Ice"] and 'cy="1854200"' in x and len(re.findall('rowId ', x)) == 2, (s[1], x.count("rowId"))

# A slide taken out: its words, picture, notes and title are gone from the file, and so is the jump to it.
s, z = change({"remove": "slide 3"})
all_ = b"".join(z.read(n) for n in z.namelist())
assert [t[0] for t in s] == ["Garden party on May 3", "Who brings what", "What is next"] and not any(w in all_ for w in (b"The money", b"Do not tell Bob", b"$250", b"hlinksldjump")) and not any("media" in n or "slide4" in n or "notesSlide1" in n for n in z.namelist()), z.namelist()
assert "ppt/theme/theme2.xml" in z.namelist() and "the money" in " ".join(s[0])

# New ones, moved ones; numbers stay those that were read.
s, z = change({"remove": "slide 1"}, {"after": "slide 2", "add": ["How to get there", "- Bus 7", "\u2022 On foot"]}, {"after": "slide 2", "add": "What to wear\nBoots"}, {"after": "slide 0", "add": ["Hello"]}, {"move": "slide 4", "after": "slide 0"})
assert [t[0] for t in s] == ["What is next", "Hello", "Who brings what", "How to get there", "What to wear", "The money"], [t[0] for t in s]
assert s[3][:3] == ["How to get there", "Bus 7", "On foot"] and s[4][1] == "Boots"
new = z.read("ppt/slides/slide5.xml").decode(); assert 'type="slidenum"' in new and "p:timing" not in new and "p:pic" not in new and "$250" not in new
s, z = change({"move": "slide 1", "after": "slide 3"}); assert [t[0] for t in s] == ["Who brings what", "The money", "Garden party on May 3", "What is next"]

for bad, says in (({"remove": "slide 9"}, "There are 4"), ({"move": "slide 1"}, "after which slide"), ({"find": "x|y", "replace": "a|b"}, "No row"), ({"cell": "B2", "to": 1}, "PowerPoint"), ({"after": "slide 1", "add": ""}, "its title first"), ({"find": "May 3", "replace": "x", "slide": 2}, "does not stand")):
    assert says in change(bad)[0], (bad, change(bad)[0])
assert "only slide" in change(*[{"remove": "slide %d" % i} for i in (1, 2, 3, 4)])[0] and "taken out already" in change({"remove": "slide 2"}, {"move": "slide 2", "after": "slide 1"})[0]

# What the speaker says goes along with the file: it is read, and changed like the rest.
assert "(speaker notes, not shown on the slide: Do not tell Bob)" in R.slides(zipfile.ZipFile(mine))
s, z = change({"find": "Do not tell Bob", "replace": "Tell all"}); assert b"Tell all" in z.read("ppt/notesSlides/notesSlide1.xml")

# Slides from nothing, which can be changed like any other.
import make_file_agent as M
text = "# Garden Club\nHow to join\n\n# What we do\n- Plant **beds**\n  - in spring\n- Share <tools> & seeds\nNotes: Ask who came.\nPoint at the map.\n# Costs\n| What | A year |\n|---|---|\n| Seeds | $1,150.50 |\n| Tools | $24 |\n# Long\n" + "\n".join("- Point %d" % i for i in range(1, 16)) + "\n# List\n| No | Name |\n" + "\n".join("| %d | N%d |" % (i, i) for i in range(1, 15))
r = json.loads(M.MakeFileAgent().perform(kind="powerpoint", name="Club.pptx", text=text)); assert r["made"] == "Club.pptx" and r["slides"] == 7, r
z = zipfile.ZipFile(os.path.join(lies, "Club.pptx")); sound_ = [s.split("\n")[1:] for s in R.slides(z).split("\n\n")]
assert [s[0] for s in sound_] == ["Garden Club", "What we do", "Costs", "Long", "Long (2)", "List", "List (2)"] and sound_[0][1] == "How to join" and sound_[1][1:4] == ["Plant beds", "in spring", "Share <tools> & seeds"], sound_
assert "Ask who came.\nPoint at the map.)" in R.slides(z) and "Point 12" in sound_[3] and "Point 13" in sound_[4] and sound_[6][1:5] == ["No", "Name", "12", "N12"]
x = z.read("ppt/slides/slide3.xml").decode(); assert x.count('algn="r"') == 3 and 'type="ctrTitle"' in z.read("ppt/slides/slide1.xml").decode()
for n in z.namelist():
    if n.endswith((".xml", ".rels")): ET.fromstring(z.read(n))
r = json.loads(C.ChangeFileAgent().perform(file="Club.pptx", changes=[{"after": "slide 3", "add": ["How to join", "Come by"]}, {"remove": "slide 2"}])); assert r["status"] == "success", r
z = zipfile.ZipFile(os.path.join(lies, r["made"])); assert "How to join\nCome by" in R.slides(z) and not any("notesSlide" in n for n in z.namelist()), z.namelist()
assert json.loads(M.MakeFileAgent().perform(kind="powerpoint", name="x", text=" "))["status"] == "error"
print("slides are changed as copies, all right")
