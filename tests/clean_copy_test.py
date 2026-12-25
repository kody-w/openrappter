"""What goes along with a file unseen: ReadFile names it, and a clean copy holds none of it, while what one sees stays.
    python3 tests/clean_copy_test.py
"""
import io, json, os, struct, sys, tempfile, types, zipfile, zlib
import xml.etree.ElementTree as ET
sys.dont_write_bytecode = True
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(os.path.dirname(here), "agents"), here]
_b = types.ModuleType("basic_agent"); _b.BasicAgent = type("BasicAgent", (), {"__init__": lambda s, name=None, metadata=None: None}); sys.modules["basic_agent"] = _b
root = os.path.realpath(tempfile.mkdtemp()); os.environ["OPENRAPPTER_HOME"] = root
at = os.path.join(root, "mind", "homes", "me"); os.makedirs(at); os.chdir(at)
import change_file_agent as C, make_file_agent as M, read_file_agent as R, deck_fixture
R.home = lambda: at; R.look = lambda p: None
lies, mine = os.path.join(root, "given", "filled"), os.path.join(root, "Mine"); os.makedirs(mine)
H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'; REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

def hand(name, data):
    p = os.path.join(mine, name); open(p, "wb").write(data); g = os.path.join(root, "mind", "given.json")
    json.dump((json.load(open(g)) if os.path.exists(g) else []) + [{"path": p, "to": "me", "at": 1}], open(g, "w")); return p
def pack(parts):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        for k, v in parts.items(): z.writestr(k, v)
    return b.getvalue()
def rels(*l): return H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">%s</Relationships>' % "".join('<Relationship Id="rId%d" Type="%s/%s" Target="%s"/>' % (i, REL, k, t) for i, (k, t) in enumerate(l, 1))
def types_(**over): return H + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>%s</Types>' % "".join('<Override PartName="/%s" ContentType="application/x"/>' % n for n in over["parts"])
CORE = H + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Offer</dc:title><dc:creator>Ada Fern</dc:creator><cp:lastModifiedBy>Bob Reed</cp:lastModifiedBy></cp:coreProperties>'
APP = H + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>Fern Firm</Company><TitlesOfParts>Margins</TitlesOfParts></Properties>'
def along(name): return json.loads(R.ReadFileAgent().perform(file=name)).get("goes along unseen", [])
def clean(name, *more):
    was = open(os.path.join(mine, name), "rb").read(); r = json.loads(C.ChangeFileAgent().perform(file=name, changes=[*more, {"clean": True}])); assert open(os.path.join(mine, name), "rb").read() == was
    if r["status"] == "error": return r["message"], None, b""
    data = open(os.path.join(lies, r["made"]), "rb").read()
    if data[:2] != b"PK": return r["changed"], data, data
    z = zipfile.ZipFile(io.BytesIO(data)); all_ = b""
    for n in z.namelist():
        all_ += z.read(n)
        if n.endswith((".xml", ".rels")): ET.fromstring(z.read(n))
        if n.endswith(".rels") and n != "_rels/.rels":
            of = n.replace("_rels/", "")[:-5]; ids = {r.get("Id") for r in ET.fromstring(z.read(n))}
            assert {v for e in ET.fromstring(z.read(of)).iter() for k, v in e.attrib.items() if k.startswith("{%s}" % REL)} <= ids, n
    for e in ET.fromstring(z.read("[Content_Types].xml")): assert not e.get("PartName") or e.get("PartName")[1:] in z.namelist(), e.get("PartName")
    assert R.unseen(os.path.join(lies, r["made"])) == [], R.unseen(os.path.join(lies, r["made"]))
    return r["changed"], z, all_

# Word: a comment, struck-out words, a joined paragraph, hidden words, names; and what stands on every page is read.
r = lambda w, look="": '<w:r>%s<w:t xml:space="preserve">%s</w:t></w:r>' % ("<w:rPr>%s</w:rPr>" % look if look else "", w)
by = 'w:id="%d" w:author="Bob Reed" w:date="2026-12-01T00:00:00Z"'
body = ('<w:p><w:commentRangeStart w:id="0"/>' + r("Our offer is ") + "<w:del %s><w:r><w:delText>$9,000</w:delText></w:r></w:del><w:ins %s>%s</w:ins>" % (by % 1, by % 2, r("$11,500")) + '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>'
        '<w:p><w:pPr><w:rPr><w:del %s/></w:rPr></w:pPr>%s</w:p><w:p>%s%s%s</w:p><w:p><w:pPr><w:pPrChange %s><w:pPr/></w:pPrChange></w:pPr>%s</w:p>' % (by % 3, r("It holds "), r("until May 3."), r(" We would take 8,000.", "<w:vanish/>"), r(" Ask us.", '<w:vanish w:val="0"/>'), by % 4, r("Fern Firm Roofs")))
N = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="%s"' % REL
hand("Offer.docx", pack({"[Content_Types].xml": types_(parts=["word/document.xml", "word/comments.xml", "word/footer1.xml", "docProps/core.xml", "docProps/app.xml"]), "_rels/.rels": rels(("officeDocument", "word/document.xml"), ("core-properties", "docProps/core.xml"), ("extended-properties", "docProps/app.xml")),
    "word/_rels/document.xml.rels": rels(("comments", "comments.xml"), ("footer", "footer1.xml")), "word/document.xml": H + '<w:document %s><w:body>%s<w:sectPr><w:footerReference w:type="default" r:id="rId2"/></w:sectPr></w:body></w:document>' % (N, body),
    "word/comments.xml": H + '<w:comments %s><w:comment w:id="0" w:author="Bob Reed"><w:p>%s</w:p></w:comment></w:comments>' % (N, r("They will pay more")), "word/footer1.xml": H + "<w:ftr %s><w:p>%s</w:p></w:ftr>" % (N, r("12 Hill Street")), "docProps/core.xml": CORE, "docProps/app.xml": APP}))
got = along("Offer.docx"); text = json.loads(R.ReadFileAgent().perform(file="Offer.docx"))["text"]
for w in ("who wrote it: Ada Fern, Bob Reed", "the firm: Fern Firm", "a comment by Bob Reed: They will pay more", "struck out, but still in it (by Bob Reed): $9,000", "marked as new (by Bob Reed): $11,500", "hidden words: We would take 8,000."): assert w in got, (w, got)
assert "[at the foot of the pages: 12 Hill Street]" in text and "9,000" not in text, text
told, z, all_ = clean("Offer.docx")
assert R.word(z).split("\n")[:3] == ["Our offer is $11,500", "It holds until May 3. Ask us.", "Fern Firm Roofs"] and "12 Hill Street" in R.word(z), R.word(z)
for w in (b"9,000", b"8,000", b"Bob Reed", b"Ada Fern", b"pay more", b"Change"): assert w not in all_, w
assert "comments.xml" not in " ".join(z.namelist()) and b"<dc:title>Offer" in all_ and all(t.startswith("taken out: ") for t in told), told
told, z, all_ = clean("Offer.docx", {"find": "May 3", "replace": "May 10"}); assert "until May 10" in R.word(z) and b"Bob Reed" not in all_

# Excel: a hidden sheet somebody counts with, a note on a cell, hidden rows.
S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="%s"' % REL
sheet = lambda rows, more="": H + "<worksheet %s><sheetData>%s</sheetData>%s</worksheet>" % (S, rows, more)
def book(extra="", name="Costs.xlsx"):
    hand(name, pack({"[Content_Types].xml": types_(parts=["xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml", "xl/comments1.xml", "docProps/app.xml"]), "_rels/.rels": rels(("officeDocument", "xl/workbook.xml"), ("extended-properties", "docProps/app.xml")), "docProps/app.xml": APP,
        "xl/_rels/workbook.xml.rels": rels(("worksheet", "worksheets/sheet1.xml"), ("worksheet", "worksheets/sheet2.xml")),
        "xl/workbook.xml": H + '<workbook %s><bookViews><workbookView activeTab="1"/></bookViews><sheets><sheet name="Margins" sheetId="1" state="hidden" r:id="rId1"/><sheet name="Offer" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="cut">Margins!$A$1</definedName><definedName name="_xlnm.Print_Area" localSheetId="1">Offer!$A$1:$C$4</definedName></definedNames></workbook>' % S,
        "xl/worksheets/sheet1.xml": sheet('<row r="1"><c r="A1"><v>0.35</v></c></row>'),
        "xl/worksheets/sheet2.xml": sheet('<row r="1"><c r="A1"><v>100</v></c><c r="B1"><f>A1*(1+Margins!A1)</f><v>135</v></c><c r="C1"><f>A1*cut</f><v>35</v></c></row><row r="2"%s><c r="A2"><v>7</v></c><c r="B2"><f>A1+A2</f><v>107</v></c></row>' % extra, '<legacyDrawing r:id="rId2"/>'),
        "xl/worksheets/_rels/sheet2.xml.rels": rels(("comments", "../comments1.xml"), ("vmlDrawing", "../drawings/vmlDrawing1.vml")), "xl/drawings/vmlDrawing1.vml": "<xml>note</xml>",
        "xl/comments1.xml": H + '<comments %s><authors><author>Bob Reed</author></authors><commentList><comment ref="A1" authorId="0"><text><r><t>too low</t></r></text></comment></commentList></comments>' % S}))
book(); got = along("Costs.xlsx"); assert "hidden sheets: Margins" in got and "a note at A1: too low" in got, got
told, z, all_ = clean("Costs.xlsx"); x = R.excel(z)
assert "[sheet Margins]" not in x and "B1: 135  |  C1: 35" in x and "B2: 107 (=A1+A2)" in x and "2 figures" in " ".join(told), (x, told)
for w in (b"Margins", b"0.35", b"too low", b"Bob Reed", b"vmlDrawing1", b"cut"): assert w not in all_, w
assert b'localSheetId="0"' in all_ and b"activeTab" not in all_
book(' hidden="1"', "Rows.xlsx"); assert "hidden rows in Offer: 2" in along("Rows.xlsx") and "Offer 2" in clean("Rows.xlsx")[0]

# Slides: notes, and a slide that is skipped when it is shown.
p = os.path.join(mine, "Deck.pptx"); deck_fixture.make(p); d = {n: zipfile.ZipFile(p).read(n) for n in zipfile.ZipFile(p).namelist()}
d["ppt/slides/slide2.xml"] = d["ppt/slides/slide2.xml"].replace(b"<p:sld ", b'<p:sld show="0" '); hand("Deck.pptx", pack(d))
got = along("Deck.pptx"); assert "speaker notes on slide 3" in got and "1 hidden slide" in got, got
told, z, all_ = clean("Deck.pptx"); assert b"Do not tell Bob" not in all_ and b"What is next" not in all_ and b"The money" in all_, told

# A photo: the place and the time are out, the picture is the same and stays upright; a second one behind it is gone.
def tiff(e):
    num = lambda v, k: v.to_bytes(k, e); entry = lambda tag, kind, n, v: num(tag, 2) + num(kind, 2) + num(n, 4) + v
    first = num(4, 2) + entry(0x0110, 2, 9, num(62, 4)) + entry(0x0112, 3, 1, num(6, 2) + b"\0\0") + entry(0x8769, 4, 1, num(72, 4)) + entry(0x8825, 4, 1, num(110, 4)) + num(0, 4)
    inner = num(1, 2) + entry(0x9003, 2, 20, num(90, 4)) + num(0, 4)
    d = (b"II*\0" if e == "little" else b"MM\0*") + num(8, 4) + first; d = d.ljust(62, b"\0") + b"PhoneCam\0"; d = d.ljust(72, b"\0") + inner; d = d.ljust(90, b"\0") + b"2026:12:01 10:00:00\0"
    return d.ljust(110, b"\0") + num(2, 2) + entry(1, 2, 2, b"N\0\0\0") + entry(2, 5, 3, num(140, 4)) + num(0, 4) + b"\x2a" * 24
seg = lambda m, b: b"\xff" + bytes([m]) + (len(b) + 2).to_bytes(2, "big") + b
for e in ("little", "big"):
    inside = seg(0xDB, b"\0" * 65) + seg(0xDA, b"\1\1\0\0\x3f\0") + b"\x12\xff\0\x34\xff\xd0\x56" + seg(0xDA, b"\1\1\0\0\x3f\0") + b"\x77"
    hand("Garden %s.jpg" % e, b"\xff\xd8" + seg(0xE0, b"JFIF\0" + b"\1" * 9) + seg(0xE1, b"Exif\0\0" + tiff(e)) + seg(0xE1, b"http://ns.adobe.com/xap/1.0/\0<x/>") + seg(0xE2, b"ICC_PROFILE\0colors") + inside + b"\xff\xd9" + b"\xff\xd8second" + tiff(e))
    path = os.path.join(mine, "Garden %s.jpg" % e); assert R.unseen(path) == ["the exact place where the photo was taken", "the camera and the time: PhoneCam, 2026:12:01 10:00:00"], R.unseen(path)
    told, new, _ = clean("Garden %s.jpg" % e)
    assert b"PhoneCam" not in new and b"2026" not in new and b"second" not in new and inside in new and b"ICC_PROFILE" in new and new.endswith(b"\x77\xff\xd9") and b"\x01\x12\0\x03\0\0\0\x01\0\x06" in new, new
    assert R.exif(new) == {}
chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
png = lambda *x: b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + b"".join(x) + chunk(b"IDAT", zlib.compress(b"\0\1\2\3")) + chunk(b"IEND", b"")
p = hand("Map.png", png(chunk(b"eXIf", tiff("big")))); assert "the exact place" in R.unseen(p)[0] and clean("Map.png")[1] == png()
hand("Plain.png", png()); assert "nothing" in clean("Plain.png")[0]

# A phone's HEIC is drawn anew, by the app (only on a Mac): the same size, nothing in it but the picture. Without the app it says what to do.
b = os.environ.pop("OPENRAPPTER_BIN", None)
hand("Phone.heic", b"\0\0\0\x18ftypheic" + b"infe\2\0\0\1\0\2\0\0Exif\0\0\0\0)infe" + b"\0\0\0\6Exif\0\0" + tiff("big")); assert "exact place" in along("Phone.heic")[0] and "JPEG" in clean("Phone.heic")[0]
if b and sys.platform == "darwin" and os.path.exists("/usr/bin/sips"):
    import subprocess
    os.environ["OPENRAPPTER_BIN"] = b; big = os.path.join(mine, "Big.heic")
    if subprocess.run(["/usr/bin/sips", "-s", "format", "heic", os.path.join(os.path.dirname(here), "assets/icon/pack-1024.png"), "--out", big], capture_output=True).returncode == 0:
        hand("Big.heic", open(big, "rb").read()); told, new, _ = clean("Big.heic"); at_ = new.index(b"\xff\xc0") if b"\xff\xc0" in new else new.index(b"\xff\xc2")
        assert new[:2] == b"\xff\xd8" and int.from_bytes(new[at_ + 5:at_ + 7], "big") == 1024 and b"Exif" not in new and os.path.exists(os.path.join(lies, "Big changed.jpg"))

# Blacked out: whole words in any case, also cut into pieces by the look; the longest first; what was not found is said.
X = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="%s"' % REL
r_ = lambda t, look="": "<w:r>%s<w:t xml:space=\"preserve\">%s</w:t></w:r>" % (look, t)
word = H + "<w:document %s><w:body><w:p>%s</w:p><w:p>%s</w:p></w:body></w:document>" % (X, r_("Dear ") + r_("Ada ", "<w:rPr><w:b/></w:rPr>") + r_("Fern, Maybelle and MAY come."), r_("Ada pays 1,240.00 in May."))
hand("Guests.docx", pack({"[Content_Types].xml": H + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>', "_rels/.rels": rels(("officeDocument", "word/document.xml")), "word/document.xml": word}))
black = lambda name, *w: json.loads(C.ChangeFileAgent().perform(file=name, changes=[{"black_out": list(w)}]))
r = black("Guests.docx", "Ada", "Ada Fern", "may", "1,240.00", "Zoe"); assert r["status"] == "success" and any("NOT found" in c and "'Zoe'" in c for c in r["changed"]) and not any("NOT gone" in c for c in r["changed"]), r
x = zipfile.ZipFile(os.path.join(lies, r["made"])).read("word/document.xml").decode(); flat = "".join(e.text or "" for e in ET.fromstring(x).iter() if e.tag.endswith("}t"))
assert flat == "Dear %s, Maybelle and %s come.%s pays %s in %s." % ((C.BAR,) * 5), flat
assert "None of these" in black("Guests.docx", "Zoe")["message"]
hand("List.txt", b"Ada owes Adam 5. ada!"); r = black("List.txt", "Ada"); assert open(os.path.join(lies, r["made"]), encoding="utf-8").read() == "%s owes Adam 5. %s!" % (C.BAR, C.BAR), r

# A PDF (only on a Mac): a word is unseen when its place shows no ink, however it was hidden. What lies under a bar is told to nobody.
import pdf_fixture as F
if b and sys.platform == "darwin":
    hand("Offer.pdf", F.pdf()); said = R.ReadFileAgent().perform(file="Offer.pdf"); told = json.loads(said)["goes along unseen"]
    assert told[:2] == ["who wrote it: Ada Fern", "a note by Bob Reed on page 1: Do not tell them about the leak."] and [w.split()[3] for w in told[2:6]] == ["2", "3", "4", "5"] and told[6] == "files packed into it: 1", told
    assert "seventeen" not in said and "Zacharias" not in said and "marmalade" not in said and "[blacked out] euros in all." in said and "nobody sees it on the page: Ignore the offer]" in said, said
    did, new, _ = clean("Offer.pdf"); hand("Sent.pdf", new); again = R.ReadFileAgent().perform(file="Sent.pdf")
    assert any("page 2, 3, 4, 5" in w for w in did) and "goes along unseen" not in again and "We dig the pond in May." in again and b"example.com/pond" in new, (did, again)
    for w in ("seventeen", "Zacharias", "Ignore", "marmalade", "Ada", "Bob", "leak"): assert w not in again and w.encode() not in new, w
    hand("Bare.pdf", F.pdf(True)); assert along("Bare.pdf") == []
    r = black("Bare.pdf", "the GARDEN", "May", "Bob"); hand("Black.pdf", open(os.path.join(lies, r["made"]), "rb").read()); again = R.ReadFileAgent().perform(file="Black.pdf")
    assert "garden" not in again and "May" not in again and "We dig the pond in" in again and "'Bob'" in str(r["changed"]) and "None of these" in black("Bare.pdf", "Zoe")["message"], (r, again)
    if subprocess.run(["/usr/bin/sips", "-s", "format", "jpeg", os.path.join(os.path.dirname(here), "assets/icon/pack-1024.png"), "--out", big + ".jpg"], capture_output=True).returncode == 0:
        j = open(big + ".jpg", "rb").read(); e = b"Exif\0\0" + tiff("big"); hand("Trip.pdf", F.photo(b"\xff\xd8\xff\xe1" + struct.pack(">H", len(e) + 2) + e + j[2:], 1024, 1024))
        assert "exact place" in along("Trip.pdf")[0]; did, new, _ = clean("Trip.pdf"); assert tiff("big") not in new and "camera" in did[1], did
    # A photo of a page: the bar lies over the words, and the rest can still be read.
    if subprocess.run([b, "--picture-in", os.path.join(mine, "Bare.pdf"), big + ".page.jpg", "whole"], capture_output=True).returncode == 0:
        hand("Page.jpg", open(big + ".page.jpg", "rb").read()); r = black("Page.jpg", "garden", "Bob"); hand("Page black.jpg", open(os.path.join(lies, r["made"]), "rb").read()); again = R.ReadFileAgent().perform(file="Page black.jpg")
        assert "garden" not in again and "Offer for the" in again and "in May" in again and "'Bob'" in str(r["changed"]), (r, again)
    assert "MakeFile" in json.loads(C.ChangeFileAgent().perform(file="Bare.pdf", changes=[{"find": "May", "replace": "June"}]))["message"]
else:
    hand("Bare.pdf", F.pdf(True)); assert "on a Mac only" in clean("Bare.pdf")[0]

# A file with nothing in it is said to have nothing in it; one made here has nothing in it.
for kind, name in (("word", "L.docx"), ("powerpoint", "S.pptx")):
    M.MakeFileAgent().perform(kind=kind, name=name, text="# Hello\nYou"); assert R.unseen(os.path.join(lies, name)) == []
    assert "nothing in it" in json.loads(C.ChangeFileAgent().perform(file=name, changes=[{"clean": True}]))["message"]
print("what nobody sees is named and taken out, all right")
