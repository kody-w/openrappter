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
# The sheet of the country: A4 in Europe, Letter in the US.
for where, wide in (("de_DE.UTF-8", 11906), ("en_US.UTF-8", 12240), ("fr_CA", 12240), ("en_GB", 11906), ("en_US@rg=dezzzz", 11906), ("zh-Hans_CN", 11906), ("C.UTF-8", 12240)):
    os.environ["LC_PAPER"] = where
    assert os.name == "nt" or M.sheet_size()[0] == wide, where
del os.environ["LC_PAPER"]
r = make(kind="word", name="Letter to the landlord.docx", text=letter)
assert r["made"] == "Letter to the landlord.docx", r
d = inside(r["made"]); doc = d["word/document.xml"]
assert "<w:b/></w:rPr><w:t xml:space=\"preserve\">cold<" in doc and "&amp; &lt;wet&gt;, 2 * 3 * 4." in doc and "|" not in doc and "Heading1" in doc and "\x07" not in doc
assert d["word/numbering.xml"].count("<w:num ") == 3 and '<w:start w:val="3"/>' in d["word/numbering.xml"], "the second list goes on at 3"
assert make(kind="text", name="Grandma's list: 'new'", text="Hi")["made"] == "Grandma\u2019s list new.txt"
# A text keeps the ending they asked for.
assert [make(kind=k, name=n, text="a,b")["made"] for k, n in (("text", "sign.md"), ("markdown", "Plan"), ("csv", "Prices"), ("text", "Cells.tsv"), ("text", "run.sh"))] == ["sign.md", "Plan.md", "Prices.csv", "Cells.tsv", "run.sh.txt"]
assert "named" not in make(kind="text", name="List", text="Hi") and make(kind="text", name="List.txt", text="Hi")["named"] == "List.txt"
# Color for the kitchen wall, none in a letter; the size also stands where the previews of a Mac and a phone look for it.
assert "w:color w:val" not in d["word/styles.xml"] + doc and "w:shd" not in doc and '<w:name w:val="Normal"/><w:rPr>' in d["word/styles.xml"]
c = inside(make(kind="word", name="Chores", color="green", letters=20, text="# Chores\n\n| Who | What |\n|---|---|\n| Ana | Dishes |\n\n1. Go\n- Rest")["made"])
assert c["word/document.xml"].count('w:fill="E4F3EA"') == 2 and "2E7D5B" in c["word/numbering.xml"] and c["word/styles.xml"].count('<w:sz w:val="40"/>') == 2 and c["word/styles.xml"].count("2E7D5B") == 4
# To look at later: the program puts it under For you, and it says so. Without the program it is a file as always.
if os.name != "nt":
    was, me = os.environ.get("OPENRAPPTER_BIN"), os.path.join(home, "me")
    with open(me, "w") as f: f.write('#!/bin/sh\nprintf %s "$2" > "' + home + '/later"\necho \'{"waits": 1, "note": "It waits."}\'\n')
    os.chmod(me, 0o700); os.environ["OPENRAPPTER_BIN"] = me
    r = make(kind="text", name="For Mom", text="Hi", for_later=True)
    assert r["note"].endswith("It waits.") and json.load(open(home + "/later")) == ["For Mom.txt"], r
    os.remove(home + "/later"); assert make(kind="text", name="Now", text="Hi")["made"] == "Now.txt" and not os.path.exists(home + "/later")
    if was is None: del os.environ["OPENRAPPTER_BIN"]
    else: os.environ["OPENRAPPTER_BIN"] = was
# Made again: a new file, the older one stays.
assert make(kind="word", name="Letter to the landlord", text="New.")["made"] == "Letter to the landlord 2.docx" and "Ortiz" in inside("Letter to the landlord.docx")["word/document.xml"]

r = make(kind="excel", name="Bills", rows=[["Bill", "Amount", "Due", "Zip", "Third"], ["Water", "$41.20", "2027-01-05", "02139", "=B2/4"], ["Power", 88.5, "2027-02-30", "10001", "=E3"], ["Back", "-$1,250.00", None, 5, '=HYPERLINK("http://x","y")'], ["All", "=SUM(B2:B4)", "=COUNT(B2:B4)", None, "=2**9**9"], [10 ** 20, "=average(b2,b3)-1", "=1+A2", "=(1+2)*3-4/2", "=cmd|'/c calc'!A1"]])
sheet = inside(r["made"])["xl/worksheets/sheet1.xml"]
at = lambda c: re.search(r'<c r="%s"[^>]*>(.*?)</c>' % c, sheet).group(0)
assert '<v>41.2</v>' in at("B2") and 's="2"' in at("B2") and 's="2"' in at("B3"), "every amount of the column shows its sign"
assert "<f>SUM(B2:B4)</f><v>-1120.3</v>" in at("B5") and "<v>3.0</v>" in at("C5") and "<v>7.0</v>" in at("D6") and "<v>63.85</v>" in at("B6"), sheet
assert "<v>46392</v>" in at("C2") and "2027-02-30" in at("C3"), "a day that is none stays words"
assert "02139" in at("D2") and "inlineStr" in at("D3"), "codes stay as they were written"
for c in ("E3", "E4", "E5", "E6"): assert "<f>" not in at(c), "no formula but plain sums: " + at(c)
r = make(kind="excel", name="Costs", rows=[["What", "Month", "Year", "Share"], ["Rent", "$1,450", "=B2*12", "=B2/B4"], ["Power", "$88.50", "=B3*12", "=B3/B4"], ["All", "=SUM(B2:B3)", "=SUM(C2:C3)", None]])
sheet = inside(r["made"])["xl/worksheets/sheet1.xml"]; assert 's="2"' in at("C2") and 's="2"' in at("C4") and "s=" not in at("D2"), "counted out of amounts, it is one too; a share is none"
# A calendar: the days are counted by the program, what comes every year comes in each, and nothing is lost without a word.
v, tell = M.months({"from": "2027-01", "months": 14, "days": [{"day": "03-14", "says": "Ana"}, {"day": "2027-12-28", "until": "01-03", "says": "Snow"}, {"day": "02-29", "says": "Leo"}, {"day": "2029-05-01", "says": "Late"}, {"day": "2027-07-05", "until": "2027-07-16", "says": "Lake"}], "week": "sunday"})
assert [(m["from"], m["to"], m["says"]) for m in v["marks"]] == [("2027-02-28", "2027-02-28", "Leo"), ("2027-03-14", "2027-03-14", "Ana"), ("2027-07-05", "2027-07-16", "Lake"), ("2027-12-28", "2028-01-03", "Snow"), ("2028-02-29", "2028-02-29", "Leo")] and v["first"] == 1, v
assert tell["these days stand in it"][1] == "Sunday 14 March 2027: Ana" and tell["not in these months, left out"] == ["2029-05-01: Late"], tell
assert [m["from"] for m in M.months({"from": "2027", "months": 1, "days": [{"day": "12-28", "until": "01-03", "says": "Snow"}]})[0]["marks"]] == ["2026-12-28"], "what began the year before reaches in"
for bad in ({"from": "soon"}, {"from": "2027-13"}, {"from": "2027-01", "months": 99}, {"from": "2027-01", "days": [{"day": "2027-02-30", "says": "x"}]}, {"from": "2027-01", "days": [{"day": "2027-05-03", "until": "2027-05-01", "says": "x"}]}, "words"):
    assert make(kind="pdf", name="Year", calendar=bad)["status"] == "error", bad
assert make(kind="word", name="Year", calendar={"from": "2027-01"})["status"] == "error"
# What Excel counts is counted here too, and no formula stands there as words.
def comes(f, rows=()): return M.Sums([["Head"] * 5] + [list(r) for r in rows] + [[f]]).result(len(rows) + 1, 0)
table = [["Ana", 78, 85, "2027-01-31", "8:15"], ["Ben", 62, None, "2027-02-28", "17:10"], ["ana", "$1,000", 3, "x", "0:30"]]
for f, want in {"=PMT(0.06/12,24,-12000)": 531.8473, "=-PMT(6%/12,24,12000)": 531.8473, "=IPMT(0.005,1,24,-12000)": 60, "=PPMT(0.005,24,24,-12000)": 529.2013, "=FV(0.05,10,-100)": 1257.7893, "=PV(0.05,10,-100)": 772.1735,
                "=NPER(0.005,-631.8473,12000)": 20.0050, "=PMT(0,12,-1200)": 100, "=ROUND(2.345,2)": 2.35, "=ROUND(-2.5,0)": -3, "=ROUNDUP(2.01,0)": 3, "=ROUNDDOWN(-2.9,0)": -2, "=INT(-2.1)": -3, "=MOD(-7,3)": 2, "=2^3^2": 64, "=-2^2": 4, "=10%*50": 5,
                "=IF(C3=\"\",B3,(B3+C3)/2)": 62, "=IF(B2>=90,\"A\",IF(B2>=70,\"C\",\"F\"))": "C", "=SUMIF(A2:A4,\"Ana\",B2:B4)": 1078, "=COUNTIF(B2:B4,\">70\")": 2, "=AVERAGEIF(C2:C4,\">0\")": 44, "=COUNTA(C2:C4)": 2, "=AVERAGE(C2:C4)": 44,
                "=(E3-E2)*24-E4*24": 8.4167, "=D3-D2": 28, "=DAY(EDATE(D2,1))": 28, "=YEAR(D2)": 2027, "=SUMPRODUCT(B2:B4,C2:C4)": 9630, "=VLOOKUP(\"ben\",A2:B4,2,FALSE)": 62, "=IFERROR(B2/C3,\"none\")": "none", "=\"Hi \"&A2&\" \"&B2/4": "Hi Ana 19.5",
                "=AND(B2>1,C2>1)": True, "=OR(B2>100,1=2)": False, "=MEDIAN(B2:B4)": 78, "=1.5E3+.5": 1500.5, "=MAX(B2:B3,99)": 99, "=TODAY()-TODAY()": 0, "=IF(C3=0,1,2)": 1, "=\"a\"=\"A\"": True, "=sum( b2 : b3 )": 140}.items():
    got = comes(f, table); assert got == want if isinstance(want, (str, bool)) else abs(got - want) < 1e-4, (f, got)
for f, why in {"=B2/C3": "#DIV/0!", "=A2+1": "#VALUE!", "=(-8)^0.5": "#NUM!", "=VLOOKUP(\"x\",A2:B4,2,0)": "#N/A", "=AVERAGE(C3:C3)": "#DIV/0!"}.items():
    try: comes(f, table); assert False, f
    except M.Fault as e: assert str(e) == why, (f, e)
for f in ("=TEXT(B2,\"0.0\")", "=LEFT(A2,1)&\"x\""):
    try: comes(f, table); assert False, f
    except M.Later: pass
for f in ('=WEBSERVICE("http://x")', "=cmd|'/c calc'!A1", "=IF(B2;1;2)", "=SUM(B2:B4", "=B2 B3", "=", "=Other!A1", '=INDIRECT("A1")', "=A5"):
    try: comes(f, table); assert False, f
    except M.Later: assert False, f
    except M.Fault: assert False, f
    except ValueError: pass
long = [["Day", "Left"], [1, 100]] + [[n, "=B%d+1" % n] for n in range(2, 5002)]; assert M.Sums(long).result(5001, 1) == 5100
r = make(kind="excel", name="Loan", rows=[["Month", "Payment", "Interest", "Left", "On", "Rate"], [0, None, None, 12000, "2027-01-31", 0.06]] + [[n, "=PMT($F$2/12,24,-$D$2)", "=D%d*$F$2/12" % (n + 1), "=IF(D%d>0,D%d-B%d+C%d,0)" % (n + 1, n + 1, n + 2, n + 2), "=E%d+30" % (n + 1)] for n in range(1, 25)] + [["Total", "=SUM(B3:B26)", "=SUM(C3:C26)", '=IF(D26<0.01,"paid","open")', "=B3/0"]])
sheet = inside(r["made"])["xl/worksheets/sheet1.xml"]; seen = r["the formulas show"]
assert seen["C27"] == 764.34 and seen["B3"] == 531.85 and seen["D27"] == "paid" and seen["E27"] == "#DIV/0!" and "typed into many formulas" not in r and "stand there as words, no formula" not in r, r
assert 't="str"' in at("D27") and "<v>paid</v>" in at("D27") and "&lt;0.01,\"paid\"" in at("D27").replace("&quot;", '"') and 't="e"' in at("E27") and 's="6"' in at("B3") and 's="3"' in at("E5") and "inlineStr" not in at("B3"), at("D27") + at("E5")
r = make(kind="excel", name="Beside", rows=[["Month", "Pays", None, "Loan", 12000], [1, "=PMT($E$2/12,24,-$E$1)", None, "Rate", 0.06], [2, "=B2", None, "Months", "=COUNT(A2:A3)*10.5"], [None, None, None, "Double", "=E1*2"]])
sheet = inside(r["made"])["xl/worksheets/sheet1.xml"]; assert "<v>12000</v>" in at("E1") and 's="1"' in at("E1") and "inlineStr" in at("D1") and "s=" not in at("E4") and r["the formulas show"]["E4"] == 24000 and r["the formulas show"]["B3"] == 531.85 and 'max="2" width="16"' in sheet, r
r = make(kind="excel", name="Typed", rows=[["a", "b"]] + [[n, "=A%d*0.0825" % (n + 1)] for n in range(1, 6)] + [["x", "=HYPERLINK(1)"]]); assert r["typed into many formulas"]["numbers"] == ["0.0825"] and r["stand there as words, no formula"][0].startswith("B7 "), r
r = make(kind="excel", name="Two", sheets=[{"name": "Prices", "rows": [["What", "Price"], ["Tea", 3.5]]}, {"name": "My order", "rows": [["n", "Costs"], [4, "=A2*Prices!B2"], ["All", "=SUM('My order'!B2:B2)"]]}]); assert r["the formulas show"] == {"My order!B2": 14.0, "My order!B3": 14.0}, r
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
# Photos and pages of other PDFs, into one: what the person handed over, by its name, in the order asked for.
import subprocess
raptr = os.path.join(home, "mind", "homes", "me"); os.makedirs(raptr); os.chdir(raptr)
def hand(*paths): json.dump([{"path": p, "to": "me"} for p in paths], open(os.path.join(home, "mind", "given.json"), "w"))
# A logo stands small at the top left, a photo as wide as the words; in a Word file and, further down, in a PDF.
import struct, zlib
def png(at, w, h):
    part = lambda k, d: struct.pack(">I", len(d)) + k + d + struct.pack(">I", zlib.crc32(k + d))
    open(at, "wb").write(b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + part(b"IDAT", zlib.compress((b"\0" + b"\x20\x60\x40" * w) * h)) + part(b"IEND", b""))
logo = os.path.join(home, "logo.png"); png(logo, 600, 240); hand(logo)
for how, wide in (("logo", 135), ("photo", 468)):
    r = make(kind="word", name="Invoice", text="# Invoice 7", **{how: "logo.png"}); z = zipfile.ZipFile(os.path.join(lies, r["made"])); w = z.read("word/document.xml").decode(); xml.dom.minidom.parseString(w)
    assert '<wp:extent cx="%d"' % (wide * 12700) in w and w.index("<w:drawing>") < w.index("Invoice 7") and z.read("word/media/image1.png") == open(logo, "rb").read() and 'Id="rId3"' in z.read("word/_rels/document.xml.rels").decode(), w
# Slides with photos: beside the lines, or over the whole slide; two in one place become two slides; the color stands in all of it.
r = make(kind="powerpoint", name="Trip", color="blue", text="# Hills\nSummer\n[photo: logo.png]\n\n# Up\n- Early\n- Soup\n[photo: Logo.png]\n\n# Sea\n[photo: logo.png]\n[photo: logo.png]\n\n# Cost\n- Little")
assert r["slides"] == 5 and r["photos in it"] == 4 and not [f for f in os.listdir(lies) if f.startswith("For a slide")], r
z = zipfile.ZipFile(os.path.join(lies, r["made"])); d = {n: z.read(n) for n in z.namelist()}; assert z.testzip() is None and sum(n.startswith("ppt/media/") for n in d) == 4 and b"2B6CB0" in d["ppt/theme/theme1.xml"]
for n in d:
    if n.endswith((".xml", ".rels")): xml.dom.minidom.parseString(d[n])
for n in range(1, 6):
    page, links = d["ppt/slides/slide%d.xml" % n].decode(), d["ppt/slides/_rels/slide%d.xml.rels" % n].decode(); assert ("<p:pic>" in page) == ("/media/image%d." % n in links) == (n < 5), n
    if n < 5: assert "ppt/media/" + re.search(r'Id="rId2"[^>]*media/([^"]+)', links).group(1) in d, links
assert "Up" in d["ppt/slides/slide2.xml"].decode() and 'cx="12192000" cy="6858000"' not in d["ppt/slides/slide2.xml"].decode() and 'cx="12192000" cy="6858000"' in d["ppt/slides/slide3.xml"].decode()
assert [(t, len(l), p) for t, l, _, _, p in M.slide_plan("# Hi\n[photo: a.jpg]\n#\n[photo: b.jpg]\n# \n[photo: c.jpg]\n#1 of all\n")] == [("Hi", 0, "a.jpg"), ("", 0, "b.jpg"), ("", 1, "c.jpg")]
assert "no file" in make(kind="powerpoint", name="Trip", text="# Hi\n[photo: gone.jpg]")["message"]
if sys.platform == "darwin" and os.environ.get("OPENRAPPTER_BIN"):   # the same slides as a PDF: a page for each, its words in real letters
    said = "# Hills\nSummer\n[photo: logo.png]\n\n# Up\n- Early\n- Soup\n[photo: logo.png]\n\n# Cost\n| What | Cost |\n|---|---|\n| Hut | $240 |\n\n# Goodbye\nSee you"
    r = make(kind="pdf", name="Trip", as_slides=True, color="rose", text=said); assert r["pages"] == 4 and r["photos in it"] == 2, r
    seen = subprocess.run([os.environ["OPENRAPPTER_BIN"], "--words-in", os.path.join(lies, r["made"])], stdin=subprocess.DEVNULL, capture_output=True).stdout.decode()
    # Blurred is measured: one picture with hard edges, one soft all over, and a plain one that nobody can judge.
    import math, struct
    def bmp(name, light):
        rows = bytes(v for x in range(400) for v in [light(x)] * 3) * 300
        with open(os.path.join(home, name), "wb") as f:
            f.write(b"BM" + struct.pack("<IHHI", 54 + len(rows), 0, 0, 54) + struct.pack("<IiiHHIIiiII", 40, 400, 300, 1, 24, 0, len(rows), 2835, 2835, 0, 0) + rows)
        return os.path.join(home, name)
    three = [bmp("hard.bmp", lambda x: 30 if x // 50 % 2 else 220), bmp("soft.bmp", lambda x: int(125 + 95 * math.sin(x / 16))), bmp("wall.bmp", lambda x: 128)]
    told = json.loads(subprocess.run([os.environ["OPENRAPPTER_BIN"], "--alike"], input=json.dumps(three).encode(), capture_output=True).stdout)
    assert told["blurred"] == three[1:2], told
    # A long narrow table on one page runs on beside itself, big; one the AI wrote in halves comes out the same, in the right order.
    long_ = "# Squares\n\n| n | sq |\n|---|---|\n" + "\n".join("| %d | %d |" % (n, n * n) for n in range(1, 51))
    halves = "# Squares\n\n| n | sq | n | sq |\n|---|---|---|---|\n" + "\n".join("| %d | %d | %d | %d |" % (n, n * n, n + 25, (n + 25) ** 2) for n in range(1, 26))
    a, b = (make(kind="pdf", name="Squares", one_page=True, letters=20, text=t) for t in (long_, halves))
    assert a["pages"] == b["pages"] == 1 and a["letters in the table"] == b["letters in the table"] >= 17 and "parts beside" in a["the long table"], (a, b)
    read = [subprocess.run([os.environ["OPENRAPPTER_BIN"], "--words-in", os.path.join(lies, x["made"])], stdin=subprocess.DEVNULL, capture_output=True).stdout.decode() for x in (a, b)]
    assert read[0].split() == read[1].split() and all(str(n * n) in read[0].split() for n in range(1, 51)), read
    # A price list in groups: big in two columns, and its first line is no heading.
    cakes = "# Cake Stand\n\n" + "\n\n".join("## " + g + "\n" + "\n".join("| %s %d | $%d.50 |" % (g, n, n) for n in range(1, 5)) for g in ("Drinks", "Cakes", "Savory", "Kids"))
    f = make(kind="pdf", name="Prices", one_page=True, letters=20, color="orange", text=cakes); assert f["pages"] == 1 and f["letters"] >= 17, f
    assert M.bare([["Coffee", "$2.00"], ["Tea", "$1.50"]]) and not M.bare([["Drink", "Price"], ["Tea", "$1.50"]]) and not M.bare([["2024", "2025"], ["3", "4"]]) and not M.bare([["Tea", "$2"]])
    assert M.word_table([["Coffee", "$2.00"], ["Tea", "$1.50"]]).count("<w:b/>") == 0 and M.word_table([["Drink", "Price"], ["Tea", "$1.50"]]).count("<w:b/>") == 2
    tune = os.path.join(home, "tune.wav")
    import wave
    with wave.open(tune, "w") as w: w.setparams((1, 2, 8000, 0, "NONE", "")); w.writeframes(b"\x10\x05\xf0\xfa" * 8000)
    json.dump([{"path": p, "to": "me"} for p in (logo, tune)], open(os.path.join(home, "mind", "given.json"), "w"))
    f = make(kind="film", name="Trip", text=said, music="tune.wav", seconds=8); assert f["made"] == "Trip.mp4" and f["seconds"] == 8 and f["slides"] == 4 and "to the very end" in f["sound"] and not [n for n in os.listdir(lies) if ".mp4." in n] and os.stat(os.path.join(lies, "Trip.mp4")).st_mode & 0o77 == 0 and os.path.getsize(os.path.join(lies, "Trip.mp4")) > 20000, f
    f = make(kind="film", name="Told", text="# Hills\n[photo: logo.png]\nNotes: We went up early, and it was still dark when we came to the hut.\n\n# Soup", music="tune.wav", read_aloud=True, stands=True)
    if f["status"] == "success":   # a Mac without any voice says so instead
        assert f["slides"] == 2 and f["seconds"] > 8 and "a voice" in f["sound"] and "wide photos whole" in f["how the photos lie in it"], f
    else: assert "voice" in f["message"], f
    assert not [n for n in os.listdir(lies) if n.startswith("Voice for")], os.listdir(lies)
    # Their own voice on one slide: it plays as long as it lasts, and their recording is still there.
    f = make(kind="film", name="Own", text="# Hills\n[photo: logo.png]\n[voice: tune.wav]\n\n# Soup"); assert f["slides"] == 2 and "their own voice tells it on 1 of the slides" in f["sound"] and f["seconds"] > 5 and os.path.getsize(tune) > 1000, f
    # A film of theirs on a slide plays there; slides on paper can't hold one.
    json.dump([{"path": p, "to": "me"} for p in (logo, tune, os.path.join(lies, "Own.mp4"))], open(os.path.join(home, "mind", "given.json"), "w"))
    g = make(kind="film", name="Both", text="# Hills\n[photo: logo.png]\n\n#\n[video: Own.mp4]"); assert g["status"] == "success" and abs(g["seconds"] - 4 - f["seconds"]) < 0.3 and "their own" in g["sound"], (f, g)
    assert M.part_of("ben.mov 0:12-0:20") == ("ben.mov", [12, 20]) and M.part_of("my 2 days.mp4, from 6.5 to 9 seconds") == ("my 2 days.mp4", [6.5, 9]) and M.part_of("a.mov (1:02:03 to the end)") == ("a.mov", [3723]) and M.part_of("Day 1-2.mov") == ("Day 1-2.mov", [])
    g = make(kind="film", name="Part", text="# Hills\n[photo: logo.png]\n\n#\n[video: Own.mp4 0:01-0:03]"); assert g["status"] == "success" and abs(g["seconds"] - 6) < 0.3, g   # only that part of it
    for wrong in ("9:00-9:10", "0:03-0:01"): assert "can't be cut out for slide 2" in make(kind="film", name="Part", text="# Hills\n[photo: logo.png]\n\n#\n[video: Own.mp4 %s]" % wrong)["message"]
    g = make(kind="film", pages=["Own.mp4 0:01-0:03"]); assert g["made"] == "Own part.mp4" and g["seconds"] == 2 and g["dots"] == "1920 x 1080", g   # one film alone keeps its shape
    assert "small enough for a mail as it is" in make(kind="film", pages=["Own.mp4"], small=True)["message"] and "does not lie in it" in make(kind="film", pages=[{"file": "Own.mp4", "pages": "9:00-9:10"}])["message"] and "no film" in make(kind="film", pages=["logo.png"])["message"]
    pressed = os.path.join(lies, "pressed.mp4"); subprocess.run([os.environ["OPENRAPPTER_BIN"], "--photo", pressed], input=json.dumps({"of a film": os.path.join(lies, "Own.mp4"), "budget": 260000}).encode(), stdout=subprocess.DEVNULL, check=True); assert 0 < os.path.getsize(pressed) <= 260000; os.remove(pressed)   # never heavier than what was asked for
    g = make(kind="film", pages=["Own.mp4"], subtitles=["0:01-0:03 Look, it rolls."]); assert g["made"] == "Own with words.mp4" and g["words under it"] == ["Look, it rolls."], g
    a, b = (os.path.join(home, n) for n in ("with.jpg", "without.jpg"))
    for at, to in (("Own with words.mp4", a), ("Own.mp4", b)): subprocess.run([os.environ["OPENRAPPTER_BIN"], "--picture-in", os.path.join(lies, at), to], stdin=subprocess.DEVNULL, check=True)
    assert open(a, "rb").read() != open(b, "rb").read() and "I hear no words" in make(kind="film", pages=["Own.mp4"], subtitles=["nothing with a time"])["message"]
    still = os.path.join(home, "still.wav")
    with wave.open(still, "w") as w: w.setparams((1, 2, 16000, 0, "NONE", "")); w.writeframes(bytes(96000))
    ear = subprocess.run([os.environ["OPENRAPPTER_BIN"], "--words-in", still], stdin=subprocess.DEVNULL, capture_output=True); assert ear.returncode or b"It is silent" in ear.stdout, ear   # a Mac without a listener says so instead
    peek = os.path.join(home, "peek.jpg"); subprocess.run([os.environ["OPENRAPPTER_BIN"], "--picture-in", os.path.join(lies, "Both.mp4"), peek], stdin=subprocess.DEVNULL, check=True); assert M.dots(open(peek, "rb").read())[0] > 1000   # pictures out of a film, on one sheet
    assert "only a film can hold it" in make(kind="powerpoint", name="Both", text="# Hills\n[video: Own.mp4]")["message"]
    assert "no recording named gone.m4a" in make(kind="film", name="Own", text="# Hills\n[voice: gone.m4a]")["message"]
    assert "no music with that name" in make(kind="film", name="Trip", text=said, music="gone.mp3")["message"] and not os.path.exists(os.path.join(lies, "Trip 2.mp4"))
    assert all(w in seen for w in ("Hills", "Summer", "Early", "Soup", "Hut", "$240", "Goodbye", "See you")) and "[page 4]" in seen, seen
cut = M.under(["0:01-0:05 " + "And now Ben tries it, and he is proud. " * 4]); assert len(cut) == 4 and cut[0][0] == 1 and cut[-1][1] == 5 and all(x[1] == y[0] for x, y in zip(cut, cut[1:])) and max(len(c[2]) for c in cut) < 90, cut   # long words in pieces that can be read, none lost
assert M.under(["as heard"], lambda: "[0:05 of sound]\n[0:00-0:03] Look.") == [[0, 3, "Look."]] and M.under("no time") == []
assert M.to_write_on("# 7\nName: ____________ Phone: ____\nOn __/__") == "# 7\nName: ________\nPhone: ________\nOn __/__"   # each on its own line, and its length does not make the letters small
assert M.dots(b"\xff\xd8\xff\xe0\0\x04ab\xff\xc0\0\x11\x08\0\xf0\x02\x58" + b"\0" * 9) == (600, 240) and M.dots(b"GIF89a") is None
assert "not both" in make(kind="word", name="x", text="Hi", logo="logo.png", photo="logo.png")["message"] and "no file" in make(kind="word", name="x", text="Hi", logo="none.png")["message"]
mine = os.path.join(home, "mine"); os.makedirs(mine)
for n in ("a.pdf", "b.PDF", "note.docx", "p.jpg"): open(os.path.join(mine, n), "w").write("x")
hand(*[os.path.join(mine, n) for n in ("a.pdf", "b.PDF", "note.docx", "p.jpg")])
there = lambda n: os.path.realpath(os.path.join(mine, n))
got = [dict(x, path=os.path.realpath(x["path"])) for x in M.page_list([{"file": "b.pdf", "pages": "3 - 1, 7"}, "a.pdf", {"file": "p.jpg", "pages": "4"}])]
assert got == [{"path": there("b.PDF"), "pages": [3, 2, 1, 7]}, {"path": there("a.pdf"), "pages": []}, {"path": there("p.jpg"), "pages": []}], got
for bad, why in (([{"file": "/etc/passwd"}], "no file"), (["note.docx"], "neither"), ([{"file": "a.pdf", "pages": "all"}], "like 1-3"), ([{}], "no file"), ("[", "as a list")):
    r = make(kind="pdf", name="X", pages=bad); assert r["status"] == "error" and why in r["message"], r
if os.environ.get("OPENRAPPTER_BIN"):
    words = lambda p: subprocess.run([os.environ["OPENRAPPTER_BIN"], "--words-in", p], stdout=subprocess.PIPE).stdout.decode()
    one = make(kind="pdf", name="One", text="# Letter to the gardener\n\n# Fourteen rose bushes please\n\n# On the third of March"); two = make(kind="pdf", name="Two", text="\n".join("Point %d of the list." % k for k in range(1, 90)))
    photo = os.path.join(mine, "photo.jpg"); subprocess.run(["/usr/bin/sips", "-s", "format", "jpeg", "-r", "180", os.path.join(lies, one["made"]), "--out", photo], stdout=subprocess.DEVNULL, check=True)
    before = open(photo, "rb").read(); hand(photo, os.path.join(mine, "a.pdf"))
    r = make(kind="pdf", name="All", pages=[{"file": "two.pdf", "pages": "2"}, {"file": "photo.jpg"}, {"file": "two.pdf", "pages": "1"}]); assert r["status"] == "success" and r["pages"] == 3 and "[page 2]\nLetter to the gardener" in r["reads now"], r
    w = words(os.path.join(lies, r["made"])); assert -1 < w.index("Point 60") < w.index("rose bushes") < w.index("Point 2 of"), w
    # A scan says that its words were read off a picture: a letter read wrong is no mistake of whoever wrote it.
    scan = os.path.join(mine, "scan.pdf"); subprocess.run(["/usr/bin/sips", "-s", "format", "pdf", "-r", "180", photo, "--out", scan], stdout=subprocess.DEVNULL, check=True)
    assert words(scan).startswith("[read off a picture]\nLetter to the gardener") and "read off" not in w, words(scan)
    assert open(photo, "rb").read() == before and b"photo.jpg" not in open(os.path.join(lies, r["made"]), "rb").read()
    r = make(kind="pdf", name="Long", pages=["two.pdf", "two.pdf", "two.pdf", "two.pdf"]); assert len(r["reads now"]) < 6200 and "goes on, all of it is there" in r["reads now"], "what is cut says so"
    assert "reads now" not in make(kind="pdf", name="First", pages=[{"file": "two.pdf", "pages": "1"}])
    # Photos: one of a kind others can't open, a small one, and many at once.
    phone = os.path.join(mine, "Phone.heic"); subprocess.run(["/usr/bin/sips", "-s", "format", "heic", os.path.join(os.path.dirname(os.path.abspath(__file__)), "../assets/icon/pack-1024.png"), "--out", phone], capture_output=True)
    if os.path.isfile(phone):
        hand(phone); r = make(kind="jpg", name="", pages=["Phone.heic"]); assert r["made"] == "Phone.jpg" and open(os.path.join(lies, "Phone.jpg"), "rb").read(3) == b"\xff\xd8\xff", r
    big = os.path.join(mine, "Big.png"); subprocess.run(["/usr/bin/sips", "-z", "3000", "2400", photo, "-s", "format", "png", "--out", big], capture_output=True, check=True); hand(big, photo, os.path.join(mine, "p.jpg"))
    r = make(kind="jpg", name="x", pages=["Big.png", "photo.jpg"], small=True); assert r["made"] == ["Big.jpg", "photo.jpg"] and b"1568" in subprocess.run(["/usr/bin/sips", "-g", "pixelHeight", os.path.join(lies, "Big.jpg")], stdout=subprocess.PIPE).stdout, r
    r = make(kind="jpg", name="Garden", pages=["photo.jpg"] * 9); assert r["made"] == "Garden.zip" and len(zipfile.ZipFile(os.path.join(lies, "Garden.zip")).namelist()) == 9 and r["photos"] == 9, r
    r = make(kind="jpg", name="", pages=[{"file": "two.pdf", "pages": "2-3"}]); assert r["made"] == ["Two page 2.jpg", "Two page 3.jpg"] and "Point 60" in words(os.path.join(lies, "Two page 2.jpg")), r
    for bad, why in (("9", "has no page 9"), ("", "Say which pages")): r = make(kind="jpg", name="", pages=[{"file": "two.pdf", "pages": bad}]); assert why in r["message"], r
    had = set(os.listdir(lies)); r = make(kind="jpg", name="x", pages=["photo.jpg", "p.jpg"]); assert r["status"] == "error" and "p.jpg is no picture" in r["message"] and set(os.listdir(lies)) == had, r
    hand(photo, os.path.join(mine, "a.pdf"))
    n = len(os.listdir(lies))
    r = make(kind="pdf", name="Small", pages=[{"file": "two.pdf"}], small=True); assert r["status"] == "error" and "can't get smaller" in r["message"], "words weigh nothing: %s" % r
    for bad, why in (([{"file": "two.pdf", "pages": "9"}], "no page 9"), (["a.pdf"], "a.pdf: It can't be opened")):
        r = make(kind="pdf", name="No", pages=bad); assert r["status"] == "error" and why in r["message"], r
    assert len(os.listdir(lies)) == n, "nothing is left behind"
# Letters as big as asked for, and all of it on one page; it knows how many pages came out.
card = "# Potatoes\n\n" + "\n".join("## Way %d\nStart in cold water.\n\n| Kind | Time |\n| Medium whole (baked) | 35 min |\n| Cubed, for mash | 15 min |\n" % n for n in range(4)) + "\n- Shake it\n- Not too full"
r = make(kind="word", name="Big", text=card, letters=20); z = zipfile.ZipFile(os.path.join(lies, r["made"])).read("word/styles.xml").decode(); assert '<w:sz w:val="40"/></w:rPr></w:rPrDefault>' in z and '<w:sz w:val="62"/>' in z, z
if sys.platform == "darwin":
    r = make(kind="pdf", name="Card", text=card); usual = r["pages"]; assert r["letters"] == 11, r
    r = make(kind="pdf", name="Card", text=card, letters=20); assert r["letters"] == 20 and r["pages"] >= max(usual, 2), r
    r = make(kind="pdf", name="Card", text=card, letters=20, one_page=True); assert r["pages"] == 1 and 8 <= r["letters"] < 20, r
    r = make(kind="pdf", name="Sign", text="# No parking\nThe gate opens to the street.", sign=True); assert r["pages"] == 1 and r["letters"] > 45 and "No parking" in words(os.path.join(lies, r["made"])).replace("\n", " "), r
    long = make(kind="pdf", name="Sign", text="# Donaudampfschifffahrtsgesellschaft", sign=True); assert long["pages"] == 1 and "Donaudampfschifffahrtsgesellschaft" in words(os.path.join(lies, long["made"])), long
    r = make(kind="pdf", name="Lost", text="# Lost cat\nCall 555 0142", sign=True, photo="Big.png"); assert r["status"] == "error", r
    hand(big); r = make(kind="pdf", name="Lost", text="# Lost cat\nCall 555 0142", sign=True, photo="Big.png"); assert r["pages"] == 1 and b"/Image" in open(os.path.join(lies, r["made"]), "rb").read(), r
    hand(logo); r = make(kind="pdf", name="Invoice", text="# Invoice 7\nFor garden work", logo="logo.png"); at = os.path.join(lies, "look.bmp"); assert r["pages"] == 1, r
    subprocess.run(["/usr/bin/sips", "-s", "format", "bmp", os.path.join(lies, r["made"]), "--out", at], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True); b = open(at, "rb").read(); os.remove(at)
    begins, w, h, deep = struct.unpack("<I", b[10:14])[0], *struct.unpack("<ii", b[18:26]), b[28] // 8; line = (w * deep + 3) // 4 * 4
    dot = lambda x, y: (lambda o: b[o:o + deep])(begins + (y if h < 0 else abs(h) - 1 - y) * line + x * deep)
    assert dot(80, 80) == dot(200, 120) != dot(10, 10) == dot(215, 80) == dot(80, 135), "72 to 207 across, 54 high"
    # Answers on a page of their own; and what stands on which page is told.
    r = make(kind="pdf", name="Test", text="# Test\n1. a\n2. b\n---\n[new page]\n---\n# Answers\n1. c"); assert r["pages"] == 2 and r["each page"]["1"].startswith("Test ... 2") and r["each page"]["2"].startswith("Answers"), r
    r = make(kind="pdf", name="Test", text="# Test\n" + "\n\n".join("%d. Problem" % n for n in range(1, 25)) + "\n[new page]\n# Answers"); assert r["pages"] == 2 and 8.8 <= r["letters"] < 11, r
    assert '<w:br w:type="page"/>' in inside(make(kind="word", name="Test", text="a\n[new page]\nb")["made"])["word/document.xml"]
    # A sheet for the fridge has color; a letter has none.
    def colored(**k):
        r = make(kind="pdf", name="Sheet", text="# Who does what\n- One\n- Two", **k); at = os.path.join(lies, "look.bmp"); assert r["pages"] == 1, r
        subprocess.run(["/usr/bin/sips", "-s", "format", "bmp", os.path.join(lies, r["made"]), "--out", at], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True); b = open(at, "rb").read(); os.remove(at)
        begins, deep = struct.unpack("<I", b[10:14])[0], b[28] // 8; return sum(max(b[o:o + 3]) - min(b[o:o + 3]) > 40 for o in range(begins, len(b) - deep, deep))
    assert colored(color="green") > 300 and colored() == 0 == colored(color="plaid")
    chart = "| Chore | Mon | Tue | Wed | Thu | Fri | Sat | Sun |\n|---|\n" + "".join("| %s | \u2610 | \u2610 | \u2610 | \u2610 | \u2610 | \u2610 | \u2610 |\n" % j for j in ("Make bed", "Load or empty the dishwasher", "Take out the trash", "Tidy the bedroom", "Vacuum one room"))
    r = make(kind="pdf", name="Chores", text="# Our chores\n## Ana\n" + chart + "## Ben\n" + chart + "## Me\n" + chart, one_page=True, color="green"); assert r["pages"] == 1 and r["letters"] >= 8, "three charts on one sheet: %s" % r
    days = [{"day": "03-14", "says": "Ana"}, {"day": "2027-07-05", "until": "2027-07-16", "says": "Lake"}]
    read = lambda n: subprocess.run([os.environ["OPENRAPPTER_BIN"], "--words-in", os.path.join(lies, n)], stdout=subprocess.PIPE).stdout.decode()
    r = make(kind="pdf", name="Year", calendar={"from": "2027-01", "days": days}); assert r["pages"] == 12 and "March" in read(r["made"]) and read(r["made"]).count("Lake") == 2, "a longer time says its name in each of its weeks: %s" % r
    r = make(kind="pdf", name="Year", one_page=True, calendar={"from": "2027-01", "days": days, "language": "de"}); assert r["pages"] == 1 and "M\u00e4rz" in read(r["made"]) and "Lake" in read(r["made"]), r
    # Names each on one line, all of one size; and a list is not torn over two columns when its heading can begin the second.
    r = make(kind="pdf", name="Cards", labels=["Ana Bell", "Tom Reed", "Joe Park", "Mia Hill", "Sam Cole"]); assert r["pages"] == 1 and 24 < r["letters"] < 60, r
    seen = subprocess.run([os.environ["OPENRAPPTER_BIN"], "--words-in", os.path.join(lies, r["made"])], stdout=subprocess.PIPE).stdout.decode(); assert all(n in seen for n in ("Tom Reed", "Joe Park", "Sam Cole")), seen
    # Read aloud into a file: words handed in, and a file whose words go to nobody.
    tale = os.path.join(mine, "tale.txt"); open(tale, "w").write("# The garden\n\nBulbs go in before the first frost. " * 4); hand(tale)
    r = make(kind="sound", name="Garden", pages=["tale.txt"]); assert r["made"] == "Garden.m4a" and r["language"] == "en" and "frost" not in json.dumps(r) and open(os.path.join(lies, r["made"]), "rb").read(12)[4:8] == b"ftyp", r
    slow = make(kind="sound", name="Garden", pages=["tale.txt"], speed=0.6); assert slow["made"] == "Garden 2.m4a" and 1.4 < int(slow["long"][2:4]) / int(r["long"][2:4]) < 1.9, (r, slow)
    r = make(kind="sound", name="Garten", text="Die Zwiebeln kommen vor dem ersten Frost in die Erde, und danach wird alles mit Laub bedeckt."); assert r["language"] == "de" and "Mac speaks" not in r["voice"], r
    had = set(os.listdir(lies)); assert all(make(kind="sound", name="x", **b)["status"] == "error" for b in (dict(text=" "), dict(pages=["none.txt"]), dict(text="x" * 200001), dict(text="---"))) and set(os.listdir(lies)) == had
    broken = os.path.join(mine, "broken.jpg"); open(broken, "w").write("no picture"); hand(broken); r = make(kind="pdf", name="Lost", text="Hello", photo="broken.jpg"); assert "can't be opened" in r["message"], r
    # Several on a sheet, to cut out.
    r = make(kind="pdf", name="Jars", labels=["#Plum jam\nAugust 2026", "# Quince jelly", "# Apple butter with cinnamon"], on_a_sheet=8); assert r["pages"] == 1 and r["on a sheet"] == 8 and r["letters"] > 11, r
    w = " ".join(words(os.path.join(lies, r["made"])).split()); assert "#" not in w and all(x in w for x in ("Plum jam August 2026", "Quince jelly", "Apple butter")), w
    hand(big); r = make(kind="pdf", name="Year", calendar={"from": "2027-01", "months": 2, "photos": ["Big.png"]}); assert r["pages"] == 2 and "Januar" in words(os.path.join(lies, r["made"])) and b"/Image" in open(os.path.join(lies, r["made"]), "rb").read(), r
    assert "no file" in make(kind="pdf", name="Year", calendar={"from": "2027-01", "photos": ["none.png"]})["message"] and "one_page" in make(kind="pdf", name="Year", one_page=True, calendar={"from": "2027-01", "photos": ["Big.png"]})["message"]
    hand(big); r = make(kind="pdf", name="Flyer", labels=["# Have you seen Miro?\nCall 555 0142"], on_a_sheet=4, photo="Big.png"); w = words(os.path.join(lies, r["made"])).replace("\u00a0", " "); assert r["pages"] == 1 and w.count("555 0142") == 4, w
    r = make(kind="pdf", name="Guests", labels=["Guest %d" % n for n in range(30)], on_a_sheet=9); assert r["pages"] == 3 and r["on a sheet"] == 10 and "Guest 29" in words(os.path.join(lies, r["made"])), r
    # A code to scan, read again on the finished sheet; a Wi-Fi in it with its password named as one.
    r = make(kind="pdf", name="Menu", text="# Our menu", sign=True, scan="https://example.com/menu?table=4"); w = words(os.path.join(lies, r["made"])); assert "it works" in r["the code"] and "and says: https://example.com/menu?table=4]" in w and "Our menu" in w.replace("\n", " "), (r, w)
    r = make(kind="pdf", name="Wifi", text="# Wi-Fi for guests", sign=True, scan="WIFI:T:WPA;S:Fern House;P:blue\\;door 7;;"); w = words(os.path.join(lies, r["made"])); assert "says: the Wi-Fi Fern House, password: blue;door 7]" in w, (r, w)
    r = make(kind="pdf", name="Wifi", text="# Wi-Fi", sign=True, scan="WIFI:T:WPA;S:Oak;P:a;b,c;;"); assert r["the code"].endswith("It says: the Wi-Fi Oak, password: a;b,c"), r
    r = make(kind="pdf", name="Tables", labels=["# Table %d" % n for n in range(1, 13)], scan="https://example.com/menu", on_a_sheet=12); assert "it works" in r["the code"] and r["pages"] == 1, r
    assert "not both" in make(kind="pdf", name="No", text="Hello", photo="Big.png", scan="https://example.com")["message"] and "too long" in make(kind="pdf", name="No", text="Hello", scan="x" * 1300)["message"]
    # A card to fold: one sheet, its inside on its head in the upper half.
    r = make(kind="pdf", name="Card", text="# Happy 80th, Rose!", inside="Dear Rose,\n80 years of roses.\n\nWith love, Sam", photo="Big.png"); assert r["pages"] == 1 and r["letters"] > 12 and "Fold the top half" in r["how to fold"], r
    assert "Happy 80th" in words(os.path.join(lies, r["made"])).replace("\n", " ") and "nothing else" in make(kind="pdf", name="Card", text="x", inside="y", labels=["z"])["message"]
    # Boxes to tick stand in place of the dots; a long list gets two columns before its letters get small; a chart takes its sheet.
    long = "# Packing\n" + "\n".join("## Bag %d\n" % n + "\n".join("- [ ] thing %d" % k for k in range(9)) for n in range(6))
    r = make(kind="pdf", name="Pack", text=long, letters=13, one_page=True); w = words(os.path.join(lies, r["made"])); assert r["pages"] == 1 and r["letters"] > 10 and "\u2022" not in w and "Bag 5" in w, (r, w[:300])
    r = make(kind="pdf", name="Chart", text="# Chores", rows=[["", "Mon", "Tue"], ["Ana", "\u2610", "\u2610"], ["Ben", "", ""]], letters=20, one_page=True); assert r["pages"] == 1 and r["letters"] == 20, r
    r = make(kind="word", name="Pack", text=long); z = zipfile.ZipFile(os.path.join(lies, r["made"])).read("word/document.xml").decode(); assert "\u2610" in z and "<w:numPr>" not in z, z[:600]
    for odd in ("huge", 900, -3): assert make(kind="pdf", name="Odd", text="Hello", letters=odd)["status"] == "success"
print("files are made, all right")
