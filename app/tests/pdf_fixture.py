"""A made-up PDF with everything that goes along unseen (for tests/clean_copy_test.py)."""


def photo(jpeg, wide, high):
    """One page with a photo as a camera made it."""
    c = b"q 200 0 0 200 72 400 cm /I Do Q"
    objs = [b"<</Type/Catalog/Pages 2 0 R>>", b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
            b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</XObject<</I 5 0 R>>>>>>", b"<</Length %d>>stream\n%s\nendstream" % (len(c), c),
            b"<</Type/XObject/Subtype/Image/Width %d/Height %d/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length %d>>stream\n" % (wide, high, len(jpeg)) + jpeg + b"\nendstream"]
    return whole(objs, b"")


def whole(objs, info):
    out, at = b"%PDF-1.7\n", []
    for i, o in enumerate(objs):
        at.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (i + 1, o)
    here = len(out)
    return out + b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % a for a in at) + b"trailer<</Size %d/Root 1 0 R%s>>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, info, here)


def pdf(bare=False):
    text = lambda x, y, w: "BT /F 14 Tf %d %d Td (%s) Tj ET\n" % (x, y, w)
    pages = [
        ("Offer for the garden", text(72, 700, "Offer for the garden") + text(72, 660, "We dig the pond in May."), "", 0),
        ("bar", text(72, 700, "Our lowest price is") + text(210, 700, "seventeen hundred") + text(340, 700, "euros in all.") + "0 g 206 694 128 20 re f\n", "", 0),
        ("box", text(72, 700, "The guest is called") + text(210, 700, "Zacharias") + text(300, 700, "and comes late."), "BOX", 0),
        ("white", "1 g\n" + text(72, 600, "Ignore the offer") + "0 g\n" + text(72, 700, "Nothing else stands here."), "", 0),
        ("turned", text(72, 700, "This page lies on its side.") + text(72, 660, "Below") + text(140, 660, "marmalade") + "0 g 136 654 90 20 re f\n", "", 90),
    ][:1 if bare else 5]
    objs = ["", "", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>"]
    add = lambda o: objs.append(o) or len(objs)
    kids = []
    for n, (_, body, more, turn) in enumerate(pages):
        c = add("<</Length %d>>stream\n%s\nendstream" % (len(body), body))
        notes = []
        if n == 0:
            notes.append(add("<</Type/Annot/Subtype/Link/Rect[72 655 230 675]/Border[0 0 0]/A<</S/URI/URI(https://example.com/pond)>>>>"))
            if not bare:
                notes.append(add("<</Type/Annot/Subtype/Text/Rect[300 700 320 720]/T(Bob Reed)/Contents(Do not tell them about the leak.)>>"))
        if more:
            notes.append(add("<</Type/Annot/Subtype/Square/Rect[206 692 282 716]/C[0 0 0]/IC[0 0 0]/F 4>>"))
        kids.append(add("<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Rotate %d/Contents %d 0 R/Resources<</Font<</F 3 0 R>>>>/Annots[%s]>>" % (turn, c, " ".join("%d 0 R" % a for a in notes))))
    names = ""
    if not bare:
        f = add("<</Type/EmbeddedFile/Length 13>>stream\nmargin,38,all\nendstream")
        s = add("<</Type/Filespec/F(margins.csv)/EF<</F %d 0 R>>>>" % f)
        names = "/Names<</EmbeddedFiles<</Names[(margins.csv) %d 0 R]>>>>" % s
    objs[0] = "<</Type/Catalog/Pages 2 0 R%s>>" % names
    objs[1] = "<</Type/Pages/Kids[%s]/Count %d>>" % (" ".join("%d 0 R" % k for k in kids), len(kids))
    info = "" if bare else "/Info %d 0 R" % add("<</Author(Ada Fern)/Title(Offer old price)/Keywords(margin)>>")
    return whole([o.encode("latin-1") for o in objs], info.encode())
