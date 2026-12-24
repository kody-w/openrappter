"""The MakeFile ability: a Word and an Excel file that hold what was said, and nothing of the person's is ever replaced.
    python3 tests/make_file_test.py
"""
import json, os, re, sys, tempfile, types, xml.dom.minidom, zipfile
sys.dont_write_bytecode = True
os.environ["OPENRAPPTER_HOME"] = home = tempfile.mkdtemp()
base = types.ModuleType("basic_agent"); base.BasicAgent = type("BasicAgent", (), {"__init__": lambda self, name=None, metadata=None: None})
sys.modules["basic_agent"] = base
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "agents"))
import make_file_agent as M

lies = os.path.join(home, "given", "filled")
make = lambda **k: json.loads(M.MakeFileAgent().perform(**k))
def inside(name):
    z = zipfile.ZipFile(os.path.join(lies, name)); assert z.testzip() is None
    for n in z.namelist(): xml.dom.minidom.parseString(z.read(n))
    return {n: z.read(n).decode() for n in z.namelist()}

letter = "# Heating\n\nDear Mr. Ortiz,\n\nIt is **cold** & <wet>, 2 * 3 * 4.\n\n1. Bedroom\n2. Bath\n\nThen:\n\n3. Call\n\n- one\n\n| What | Cost |\n|---|---|\n| Heater | $40 |\n\nSam\x07"
r = make(kind="word", name="Letter to the landlord.docx", text=letter)
assert r["made"] == "Letter to the landlord.docx", r
d = inside(r["made"]); doc = d["word/document.xml"]
assert "<w:b/></w:rPr><w:t xml:space=\"preserve\">cold<" in doc and "&amp; &lt;wet&gt;, 2 * 3 * 4." in doc and "|" not in doc and "Heading1" in doc and "\x07" not in doc
assert d["word/numbering.xml"].count("<w:num ") == 3 and '<w:start w:val="3"/>' in d["word/numbering.xml"], "the second list goes on at 3"
# Made again: a new file, the older one stays.
assert make(kind="word", name="Letter to the landlord", text="New.")["made"] == "Letter to the landlord 2.docx" and "Ortiz" in inside("Letter to the landlord.docx")["word/document.xml"]

r = make(kind="excel", name="Bills", rows=[["Bill", "Amount", "Due", "Zip", "Third"], ["Water", "$41.20", "2027-01-05", "02139", "=B2/4"], ["Power", 88.5, "2027-02-30", "10001", "=E3"], ["Back", "-$1,250.00", None, 5, '=HYPERLINK("http://x","y")'], ["All", "=SUM(B2:B4)", "=COUNT(B2:B4)", None, "=2**9**9"], [10 ** 20, "=average(b2,b3)-1", "=1+A2", "=(1+2)*3-4/2", "=cmd|'/c calc'!A1"]])
sheet = inside(r["made"])["xl/worksheets/sheet1.xml"]
at = lambda c: re.search(r'<c r="%s"[^>]*>(.*?)</c>' % c, sheet).group(0)
assert '<v>41.2</v>' in at("B2") and 's="2"' in at("B2") and 's="2"' in at("B3"), "every amount of the column shows its sign"
assert "<f>SUM(B2:B4)</f><v>-1120.3</v>" in at("B5") and "<v>3</v>" in at("C5") and "<v>7.0</v>" in at("D6") and "<v>63.85</v>" in at("B6"), sheet
assert "<v>46392</v>" in at("C2") and "2027-02-30" in at("C3"), "a day that is none stays words"
assert "02139" in at("D2") and "inlineStr" in at("D3"), "codes stay as they were written"
for c in ("E3", "E4", "E5", "E6"): assert "<f>" not in at(c), "no formula but plain sums: " + at(c)
r = make(kind="excel", name="Costs", rows=[["What", "Month", "Year", "Share"], ["Rent", "$1,450", "=B2*12", "=B2/B4"], ["Power", "$88.50", "=B3*12", "=B3/B4"], ["All", "=SUM(B2:B3)", "=SUM(C2:C3)", None]])
sheet = inside(r["made"])["xl/worksheets/sheet1.xml"]; assert 's="2"' in at("C2") and 's="2"' in at("C4") and "s=" not in at("D2"), "counted out of amounts, it is one too; a share is none"
r = make(kind="excel", name="Year", sheets=[{"name": "May/June", "rows": [{"What": "Rent", "Euro": "\u20ac900"}]}, {"name": "may june", "rows": '[["a"],[1]]'}, {"name": "", "rows": [["b"], [True]]}])
d = inside(r["made"]); assert r["rows"] == [1, 1, 1] and re.findall('sheet name="([^"]*)"', d["xl/workbook.xml"]) == ["May June", "may june 2", "Sheet 3"] and 's="4"' in d["xl/worksheets/sheet1.xml"]

assert make(kind="text", name="../../../CON", text="hi")["made"] == "My CON.txt" and make(kind="text", name="", text="hi")["made"] == "My file.txt"
for bad in (dict(kind="excel", rows="nonsense"), dict(kind="excel", rows=[]), dict(kind="word", text=" "), dict(kind="html", text="x"), dict(kind="text", text="x" * 500000)): assert make(name="x", **bad)["status"] == "error", bad
assert all(os.stat(os.path.join(lies, f)).st_mode & 0o077 == 0 for f in os.listdir(lies)) or os.name == "nt"
# As a PDF: what is drawn, and that no empty file is left where nothing can draw.
p = M.paper("# Hi\n\n3. c\n4. d\n- e", [["What", "Cost"], ["Rent", "$1,450"], ["All", "=SUM(B2:B2)"]], "T")["blocks"]
assert [b.get("mark") for b in p] == [None, None, "3.", "4.", None, None] and [c["runs"][0][0] for c in p[-1]["rows"][2]] == ["All", "$1,450.00"] and p[-1]["rows"][0][1]["right"] and not p[-1]["rows"][0][0]["right"]
had = set(os.listdir(lies)); r = make(kind="pdf", name="Letter", text="Hi there")
if os.environ.get("OPENRAPPTER_BIN"):
    data = open(os.path.join(lies, r["made"]), "rb").read(); assert data.startswith(b"%PDF") and len(data) > 1000
else:
    assert r["status"] == "error" and set(os.listdir(lies)) == had
print("files are made, all right")
