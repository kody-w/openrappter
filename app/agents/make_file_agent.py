"""MakeFile: a letter as a Word file or a PDF, a table as an Excel file, words as a text file.

The file stands under the answer, to open with one press. It lies in OpenRappter's own folder and is sent nowhere; no file
of the person's is ever changed or replaced. Word and Excel files are written here by hand (they are small zips of XML),
so nothing has to be installed.
"""
import concurrent.futures
import decimal
import math
import datetime
import importlib.util
import io
import json
import os
import re
import struct
import subprocess
import zipfile

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/make_file_agent",
    "version": "1.0.0",
    "display_name": "Make File",
    "description": "Makes a Word, Excel, PDF or text file of what was written.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}

MOST = 400000
HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG = "http://schemas.openxmlformats.org/package/2006"
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
X = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"


def clean(text):
    """As XML may hold it."""
    text = re.sub("[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]", "", str(text))
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def packed(parts):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, words in parts:
            z.writestr(zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0)), words if isinstance(words, bytes) else words.encode("utf-8"), zipfile.ZIP_DEFLATED)
    return out.getvalue()


def package(main, kind, more=(), inner=()):
    """The parts every such file has: what is in it, and which part comes first."""
    types = "".join('<Override PartName="/%s" ContentType="application/vnd.openxmlformats-officedocument.%s+xml"/>' % t for t in [(main, kind)] + [(n, k) for n, k, _ in more])
    folder, name = main.split("/")
    links = "".join('<Relationship Id="%s" Type="%s/%s" Target="%s"/>' % (i, REL, what, to) for i, what, to in inner)
    return [("[Content_Types].xml", HEAD + '<Types xmlns="%s/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
             '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>%s</Types>' % (PKG, types)),
            ("_rels/.rels", HEAD + '<Relationships xmlns="%s/relationships"><Relationship Id="rId1" Type="%s/officeDocument" Target="%s"/></Relationships>' % (PKG, REL, main)),
            ("%s/_rels/%s.rels" % (folder, name), HEAD + '<Relationships xmlns="%s/relationships">%s</Relationships>' % (PKG, links))] + [(n, w) for n, _, w in more]


def pieces(line):
    """A line's words, with **these** bold and *these* leaning: (words, bold, leaning)."""
    out = []
    for part in re.split(r"(\*\*[^*\n]+\*\*|(?<![\w*])\*[^*\s][^*\n]*\*(?![\w*]))", line):
        if not part:
            continue
        if part.startswith("**") and part.endswith("**") and len(part) > 4:
            out.append((part[2:-2], True, False))
        elif part.startswith("*") and part.endswith("*") and len(part) > 2:
            out.append((part[1:-1], False, True))
        else:
            out.append((part, False, False))
    return [(t.replace("\t", "    "), b, i) for t, b, i in out]


def runs(line, bold=False):
    out = []
    for text, b, i in pieces(line):
        look = ("<w:b/>" if b or bold else "") + ("<w:i/>" if i else "")
        out.append('<w:r>%s<w:t xml:space="preserve">%s</w:t></w:r>' % ("<w:rPr>%s</w:rPr>" % look if look else "", clean(text)))
    return "".join(out)


def cells(line):
    return [c.strip() for c in line.strip().strip("|").split("|")]


def bare(rows):
    """Whether the first row is one like the others: a price stands in it where all the others have one too."""
    amounts = lambda x: [str(r[x]).replace("*", "").strip() for r in rows if x < len(r)]
    return len(rows) > 1 and any(MONEY.fullmatch(amounts(x)[0]) and all(MONEY.fullmatch(w) or NUMBER.fullmatch(w) for w in amounts(x)) for x in range(len(rows[0])))


def word_table(rows):
    heading = not bare(rows)
    many = max(len(r) for r in rows)
    edge = "".join('<w:%s w:val="single" w:sz="4" w:space="0" w:color="BBBBBB"/>' % s for s in ("top", "left", "bottom", "right", "insideH", "insideV"))
    out = '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>%s</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>%s</w:tblGrid>' % (
        edge, '<w:gridCol w:w="%d"/>' % (9000 // many) * many)
    for n, row in enumerate(rows):
        out += "<w:tr>" + "".join('<w:tc><w:tcPr><w:tcW w:w="%d" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr>%s</w:p></w:tc>' % (9000 // many, runs(c, n == 0 and heading))
                                  for c in row + [""] * (many - len(row))) + "</w:tr>"
    return out + "</w:tbl>"


def blocks(text):
    """Headings (#), lists (- and 1.), tables (| a | b |), rules (---). Every other line is a line of its own."""
    lines, out, i, counting = text.replace("\r\n", "\n").split("\n"), [], 0, False
    while i < len(lines):
        line = lines[i].rstrip()
        if line.lstrip().startswith("|") and line.count("|") > 1:
            rows = []
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                if not re.fullmatch(r"[\s|:-]+", lines[i]):
                    rows.append(cells(lines[i]))
                i += 1
            if rows:
                out.append(("table", 0, rows))
            counting = False
            continue
        i += 1
        head = re.match(r"(#{1,3})\s+(.*)", line)
        item = re.match(r"(\s*)[-*\u2022]\s+(.*)", line)
        number = re.match(r"(\s*)(\d{1,3})[.)]\s+(.*)", line)
        if number and not head:   # each list counts from its own start
            out.append(("number" if counting else "first number", int(number.group(2)), number.group(3)))
            counting = True
            continue
        if line.strip():
            counting = False
        if head:
            out.append(("head", len(head.group(1)), head.group(2)))
        elif re.fullmatch(r"(?i)\s*\[(?:new page|page break)\]\s*", line):
            if out and out[-1][0] == "rule":   # a line drawn there says the same
                out.pop()
            out.append(("page", 0, ""))
        elif re.fullmatch(r"\s*(-{3,}|\*{3,}|_{3,})\s*", line):
            if not out or out[-1][0] != "page":
                out.append(("rule", 0, ""))
        elif item:
            out.append(("item", min(1, len(item.group(1)) // 2), item.group(2)))
        else:
            out.append(("line", 0, line))
    return out


def word(text):
    """The body of a Word file, and where each of its counted lists starts."""
    body, starts = [], []
    para = lambda inner, look="": '<w:p>%s%s</w:p>' % ("<w:pPr>%s</w:pPr>" % look if look else "", inner)
    for kind, n, what in blocks(text):
        if kind == "table":
            body += [word_table(what), para("")]
        elif kind in ("number", "first number"):
            if kind == "first number":
                starts.append(n)
            body.append(para(runs(what), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="%d"/></w:numPr><w:spacing w:after="40"/>' % (len(starts) + 1)))
        elif kind == "head":
            body.append(para(runs(what), '<w:pStyle w:val="Heading%d"/>' % n))
        elif kind in ("item", "line") and BOX.match(what):   # a box to tick, and no dot before it
            body.append(para(runs("\u2610\u00a0\u00a0" + BOX.sub("", what)), '<w:spacing w:after="40"/><w:ind w:left="%d" w:hanging="360"/>' % (360 + 360 * n)))
        elif kind == "item":
            body.append(para(runs(what), '<w:numPr><w:ilvl w:val="%d"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="40"/>' % n))
        elif kind == "page":
            body.append(para('<w:r><w:br w:type="page"/></w:r>'))
        elif kind == "rule":
            body.append(para("", '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="BBBBBB"/></w:pBdr>'))
        else:
            body.append(para(runs(what)))
    return body, starts


def sheet_size():
    """Width and height of the paper here, in twentieths of a point: Letter in the Americas that use it, A4 everywhere else.
    The computer is asked for its region; when it does not say, Letter."""
    where = ""
    try:
        if os.name == "nt":
            import ctypes
            into = ctypes.create_unicode_buffer(16)
            if ctypes.windll.kernel32.GetLocaleInfoEx(None, 0x100A, into, 16) and into.value in ("1", "9"):   # what the region prints on
                where = "US" if into.value == "1" else "DE"
        elif os.path.exists("/usr/bin/defaults") and not os.environ.get("LC_PAPER"):
            where = subprocess.run(["/usr/bin/defaults", "read", "-g", "AppleLocale"], stdin=subprocess.DEVNULL, capture_output=True, timeout=5).stdout.decode("utf-8", "replace")
    except (OSError, AttributeError, subprocess.TimeoutExpired):
        pass
    where = where or os.environ.get("LC_PAPER") or os.environ.get("LC_ALL") or os.environ.get("LANG") or ""
    told = re.search(r"rg=([A-Za-z]{2})", where) or re.search(r"[_-]([A-Z]{2})(?:[.@].*)?$", where.strip()) or re.fullmatch(r"([A-Z]{2})", where)
    land = told.group(1).upper() if told else "US"
    return (12240, 15840) if land in ("US", "CA", "MX", "PH", "CL", "CO", "VE", "GT", "CR", "PA", "PR", "DO", "SV", "NI", "HN") else (11906, 16838)


def dots(data):
    """How wide and how high a PNG or a JPEG is, or nothing."""
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) > 24:
        return struct.unpack(">II", data[16:24])
    at = 2
    while data[:2] == b"\xff\xd8" and at + 9 < len(data) and data[at] == 0xFF:
        mark, long_ = data[at + 1], struct.unpack(">H", data[at + 2:at + 4])[0]
        if 0xC0 <= mark <= 0xCF and mark not in (0xC4, 0xC8, 0xCC):
            high, wide = struct.unpack(">HH", data[at + 5:at + 9])
            return wide, high
        at += 2 + long_
    return None


def drawing(size, small):
    """A picture at the top of a Word file: a logo small at the left, a photo as wide as the words and no higher than a third of the page."""
    w, h = size
    k = min(200 / w, 54 / h) if small else min(468 / w, 270 / h)
    w, h = int(w * k * 12700), int(h * k * 12700)
    return ('<w:p><w:pPr>%s<w:spacing w:after="200"/></w:pPr><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="%d" cy="%d"/>'
            '<wp:docPr id="1" name="Picture 1"/><a:graphic xmlns:a="%s"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
            '<pic:nvPicPr><pic:cNvPr id="1" name="Picture 1"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="%s" r:embed="rId3"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
            '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="%d" cy="%d"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
            % ("" if small else '<w:jc w:val="center"/>', w, h, A, REL, w, h))


PAINTS = {"green": ("2E7D5B", "E4F3EA"), "blue": ("2B6CB0", "E3EEF9"), "orange": ("C2571A", "FCEBDD"), "rose": ("B83A66", "FBE6ED"), "violet": ("6B4FB3", "ECE7F8")}   # as in native/Paper.swift


def docx(text, letters=11, photo=None, small=False, color=None):
    body, starts = word(text)
    ink, pale = PAINTS.get(color, (None, None))
    if ink:   # the first row of a table stands on the pale color
        body = [re.sub(r"(<w:tbl>.*?<w:tr>)(.*?)(</w:tr>)", lambda m: m.group(1) + m.group(2).replace("</w:tcPr>", '<w:shd w:val="clear" w:color="auto" w:fill="%s"/></w:tcPr>' % pale) + m.group(3), b, flags=re.S) for b in body]
    look = photo and ("png" if photo[:1] == b"\x89" else "jpg")
    if look:
        body = [drawing(dots(photo), small)] + list(body)
    lists = len(starts)
    face = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>'
    size = lambda n, before: '<w:style w:type="paragraph" w:styleId="Heading%d"><w:name w:val="heading %d"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/>%s<w:spacing w:before="%d" w:after="80"/><w:outlineLvl w:val="%d"/></w:pPr><w:rPr>%s<w:b/>%s<w:sz w:val="%d"/></w:rPr></w:style>' % (n, n, '<w:pBdr><w:bottom w:val="single" w:sz="18" w:space="4" w:color="%s"/></w:pBdr>' % ink if ink and n == 1 else "", before, n - 1, face, '<w:color w:val="%s"/>' % ink if ink else "", round({1: 44 if ink else 34, 2: 28, 3: 24}[n] * letters / 11))
    styles = HEAD + ('<w:styles xmlns:w="%s"><w:docDefaults><w:rPrDefault><w:rPr>%s<w:sz w:val="%d"/></w:rPr></w:rPrDefault>'
                     '<w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr>%s<w:sz w:val="%d"/></w:rPr></w:style>%s</w:styles>'   # said twice: the previews of a Mac and a phone read only the style
                     % (W, face, letters * 2, face, letters * 2, "".join(size(n, b) for n, b in ((1, 240), (2, 200), (3, 160)))))
    level = lambda n, kind, mark, start=1: '<w:lvl w:ilvl="%d"><w:start w:val="%d"/><w:numFmt w:val="%s"/><w:lvlText w:val="%s"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="%d" w:hanging="360"/></w:pPr>%s</w:lvl>' % (n, start, kind, mark, 720 * (n + 1) - 360 * n, '<w:rPr><w:b/><w:color w:val="%s"/></w:rPr>' % ink if ink else "")
    kinds = ['<w:abstractNum w:abstractNumId="0">%s%s</w:abstractNum>' % (level(0, "bullet", "\u2022"), level(1, "bullet", "\u2013"))]
    kinds += ['<w:abstractNum w:abstractNumId="%d">%s</w:abstractNum>' % (n + 1, level(0, "decimal", "%1.", starts[n])) for n in range(lists)]
    numbers = HEAD + '<w:numbering xmlns:w="%s">%s%s</w:numbering>' % (W, "".join(kinds), "".join('<w:num w:numId="%d"><w:abstractNumId w:val="%d"/></w:num>' % (n + 1, n) for n in range(lists + 1)))
    page = '<w:sectPr><w:pgSz w:w="%d" w:h="%d"/>' % sheet_size() + '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>'
    kind = "wordprocessingml.%s"
    return packed(package("word/document.xml", kind % "document.main", [("word/styles.xml", kind % "styles", styles), ("word/numbering.xml", kind % "numbering", numbers)],
                          [("rId1", "styles", "styles.xml"), ("rId2", "numbering", "numbering.xml")] + ([("rId3", "image", "media/image1." + look)] if look else []))
                  + ([("word/media/image1." + look, photo)] if look else [])
                  + [("word/document.xml", HEAD + '<w:document xmlns:w="%s"><w:body>%s%s</w:body></w:document>' % (W, "".join(body), page))])


def column(n):
    out = ""
    n += 1
    while n:
        n, r = divmod(n - 1, 26)
        out = chr(65 + r) + out
    return out


MONEY = re.compile(r"\(?-?\s*[$\u20ac\u00a3]\s*-?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?\)?")


SIGNS = {"$": 2, "\u20ac": 4, "\u00a3": 5}
NUMBER = re.compile(r"-?(0|[1-9]\d{0,14})(\.\d+)?|-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?")


def number(v):
    """What a cell counts as, or nothing."""
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return v if v == v and abs(v) < 1e15 else None
    v = str(v).strip()
    if NUMBER.fullmatch(v):
        return float(v.replace(",", ""))
    if MONEY.fullmatch(v):
        return float(re.sub(r"[^\d.]", "", v)) * (-1 if "-" in v or v.startswith("(") else 1)
    return None


class Later(ValueError):
    """A formula that is one, but Excel has to count it."""


class Fault(ValueError):
    """What Excel shows in the cell too: #DIV/0!, #VALUE!, #NUM!, #N/A."""


class Words(str):
    """Text of a cell that is no number and no formula, whatever it looks like."""


# Counted here / written as they are, for Excel to count. Nothing that reads files or the web, starts something or builds addresses.
COUNTS = set("SUM AVERAGE MIN MAX COUNT COUNTA ROUND ROUNDUP ROUNDDOWN INT ABS MOD SQRT POWER MEDIAN IF IFERROR AND OR NOT SUMIF COUNTIF AVERAGEIF "
             "SUMPRODUCT PMT IPMT PPMT FV PV NPER VLOOKUP TODAY EDATE YEAR MONTH DAY".split())
EXCELS = set("TEXT INDEX MATCH HLOOKUP LEFT RIGHT MID LEN TRIM UPPER LOWER CONCATENATE SUBSTITUTE SUMIFS COUNTIFS AVERAGEIFS COUNTBLANK RANK LARGE SMALL STDEV VAR "
             "DATE DATEDIF WEEKDAY WEEKNUM NETWORKDAYS WORKDAY EOMONTH HOUR MINUTE TIME NOW CHOOSE ISBLANK ISNUMBER ISTEXT RATE NPV IRR CEILING FLOOR LN LOG LOG10 EXP PI".split())
PART = re.compile(r"""\s*(?:"((?:[^"]|"")*)"|(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?(?![\w(])|\.\d+)|([A-Za-z][A-Za-z0-9.]*)(?=\()|(TRUE|FALSE|true|false)(?![\w(])"""
                  r"""|((?:'(?:[^']|'')+'|[A-Za-z_]\w*)!)?(\$?[A-Za-z]{1,3}\$?\d{1,7})(?![\w(])|(<=|>=|<>|[-+*/^&=<>(),:%]))""")
DAY0 = datetime.date(1899, 12, 30)


def serial(v):
    """A day like 2027-05-15 as Excel counts it, or None."""
    try:
        return float((datetime.date(*map(int, v.strip().split("-"))) - DAY0).days) if re.fullmatch(r"\d{4}-\d\d-\d\d", v.strip()) else None
    except ValueError:
        return None


class Sums:
    """Counts the formulas of one sheet, so that a preview and a phone show what comes out too, and it can be told rightly."""

    def __init__(self, rows, book=None):
        self.rows, self.known, self.trees, self.book, self.warm = rows, {}, {}, book if book is not None else {}, False

    def at(self, name):
        letters, n = re.fullmatch(r"\$?([A-Z]{1,3})\$?(\d{1,7})", name.upper()).groups()
        x = 0
        for c in letters:
            x = x * 26 + ord(c) - 64
        return int(n) - 1, x - 1

    def value(self, y, x):
        """The number of that cell, None for words or nothing. ValueError: a formula that no number comes out of here."""
        v = self.result(y, x)
        if isinstance(v, str) and self.formula(y, x):
            raise ValueError
        return None if isinstance(v, str) else float(v) if v is not None else None

    def formula(self, y, x):
        v = self.rows[y][x] if 0 <= y < len(self.rows) and x < len(self.rows[y]) else None
        return v if isinstance(v, str) and not isinstance(v, Words) and v.strip().startswith("=") else None

    def result(self, y, x):
        """What the cell shows: a number, words, True, False or None. Later: only Excel can count it. Fault: it shows an error."""
        f = self.formula(y, x)
        if f is None:
            v = self.rows[y][x] if 0 <= y < len(self.rows) and x < len(self.rows[y]) else None
            if v is None or v == "" or isinstance(v, Words) or y == 0 and isinstance(v, str):
                return v or None
            if isinstance(v, bool):
                return "yes" if v else "no"
            n = number(v)
            n = serial(v) if n is None and isinstance(v, str) else n
            return float(n) if n is not None else str(v)
        if not self.warm:   # from the top, so that a long balance is no deep well
            self.warm = True
            for a, r in enumerate(self.rows):
                for b in range(len(r)):
                    if self.formula(a, b):
                        try:
                            self.result(a, b)
                        except (ValueError, RecursionError):
                            pass
        if (y, x) not in self.known:
            self.known[y, x] = ValueError("it needs itself")
            try:
                v = self.count(self.tree(y, x))
                if isinstance(v, list):
                    raise ValueError
                v = 0.0 if v is None else v
                self.known[y, x] = round(v, 10) + 0.0 if isinstance(v, float) else v
            except ZeroDivisionError:
                self.known[y, x] = Fault("#DIV/0!")
            except OverflowError:
                self.known[y, x] = Fault("#NUM!")
            except RecursionError:
                self.known[y, x] = Later()
            except ValueError as e:
                self.known[y, x] = e if type(e) in (Later, Fault) else ValueError(str(e))
        if isinstance(self.known[y, x], Exception):
            raise self.known[y, x]
        return self.known[y, x]

    def date(self, y, x, deep=0):
        """Whether a day stands there, or a day some days on."""
        f = self.formula(y, x)
        if f is None:
            v = self.rows[y][x] if 0 <= y < len(self.rows) and x < len(self.rows[y]) else None
            return isinstance(v, str) and serial(v) is not None
        m = re.fullmatch(r"=\s*(?:TODAY\(\)|(?:EDATE\(\s*)?(\$?[A-Z]{1,3}\$?\d{1,7}))\s*(?:[-+,]\s*(?:\d+|\$?[A-Z]{1,3}\$?\d{1,7})\s*\)?)?\s*", f.strip().upper())
        if not m or deep > 400:
            return False
        ends = re.findall(r"\$?[A-Z]{1,3}\$?\d{1,7}", f.upper())
        return (not m.group(1) or self.date(*self.at(m.group(1)), deep + 1)) and not (len(ends) > (1 if m.group(1) else 0) and self.date(*self.at(ends[-1]), deep + 1))

    # Reading a formula.

    def tree(self, y, x):
        f, left, at = self.formula(y, x).strip()[1:].rstrip(), [], 0
        while at < len(f):
            m = PART.match(f, at)
            if not m:
                raise ValueError
            s, n, do, yes, sheet, ref, sign = m.groups()
            left.append(("n", float(n)) if n else ("f", do.upper()) if do else ("b", yes.upper() == "TRUE") if yes else ("r", (sheet, ref)) if ref else ("o", sign) if sign else ("s", s.replace('""', '"')))
            at = m.end()
        node, i = self.two(left, 0, 0)
        if i != len(left):
            raise ValueError
        return node

    LEVELS = [("=", "<", ">", "<=", ">=", "<>"), ("&",), ("+", "-"), ("*", "/"), ("^",)]

    def two(self, t, i, level):
        if level == len(self.LEVELS):
            return self.one(t, i)
        a, i = self.two(t, i, level + 1)
        while i < len(t) and t[i][0] == "o" and t[i][1] in self.LEVELS[level]:
            b, k = self.two(t, i + 1, level + 1)
            a, i = ("two", t[i][1], a, b), k
        return a, i

    def one(self, t, i):
        if i >= len(t):
            raise ValueError
        kind, v = t[i]
        if kind == "o" and v in "+-":
            a, i = self.one(t, i + 1)
            return ("two", "-", ("n", 0.0), a) if v == "-" else a, i
        if kind == "o" and v == "(":
            a, i = self.two(t, i + 1, 0)
            if i >= len(t) or t[i] != ("o", ")"):
                raise ValueError
            i += 1
        elif kind == "r":
            a, i = ("r",) + v, i + 1
            if i + 1 < len(t) and t[i] == ("o", ":") and t[i + 1][0] == "r" and not t[i + 1][1][0]:
                a, i = ("range", v[0], v[1], t[i + 1][1][1]), i + 2
        elif kind == "f":
            if v not in COUNTS | EXCELS:
                raise ValueError("%s is no function I may write" % v)
            all_, i = [], i + 2
            if i < len(t) and t[i] == ("o", ")"):
                i += 1
            else:
                while True:
                    b, i = (("s", ""), i) if i < len(t) and t[i] in (("o", ","), ("o", ")")) else self.two(t, i, 0)
                    all_.append(b)
                    if i >= len(t) or t[i][0] != "o" or t[i][1] not in ",)":
                        raise ValueError
                    i += 1
                    if t[i - 1][1] == ")":
                        break
            a = ("f", v, all_)
        elif kind in "nsb":
            a, i = (kind, v), i + 1
        else:
            raise ValueError
        while i < len(t) and t[i] == ("o", "%"):
            a, i = ("two", "/", a, ("n", 100.0)), i + 1
        return a, i

    # Counting it.

    def of(self, sheet):
        if not sheet:
            return self
        name = sheet[:-1].strip("'").replace("''", "'").lower()
        if name not in self.book:
            raise ValueError("there is no sheet %s" % name)
        return self.book[name]

    @staticmethod
    def num(v):
        if v is None or isinstance(v, (bool, float, int)):
            return float(v or 0)
        n = number(v)
        n = serial(v) if n is None else n
        m = re.fullmatch(r"\s*(\d{1,2}):(\d\d)(?::(\d\d))?\s*", v)
        if n is None and m:
            n = (int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3) or 0)) / 86400
        if n is None:
            raise Fault("#VALUE!")
        return n

    @staticmethod
    def said(v):
        return "" if v is None else str(v).upper() if isinstance(v, bool) else v if isinstance(v, str) else format(v, ".10g")

    @staticmethod
    def same(op, a, b):
        blank = lambda v, w: v if v is not None else "" if isinstance(w, str) else False if isinstance(w, bool) else 0.0
        a, b = blank(a, b), blank(b, a)
        key = lambda v: (2, v) if isinstance(v, bool) else (1, v.lower()) if isinstance(v, str) else (0, round(v, 12))
        a, b = key(a), key(b)
        return {"=": a == b, "<>": a != b, "<": a < b, ">": a > b, "<=": a <= b, ">=": a >= b}[op]

    def count(self, n):
        kind = n[0]
        if kind in "nsb":
            return n[1]
        if kind == "r":
            s = self.of(n[1])
            return s.result(*s.at(n[2]))
        if kind == "range":
            s = self.of(n[1])
            (y1, x1), (y2, x2) = s.at(n[2]), s.at(n[3])
            return [[s.result(y, x) for x in range(min(x1, x2), max(x1, x2) + 1)] for y in range(min(y1, y2), min(max(y1, y2) + 1, max(len(s.rows), min(y1, y2) + 1)))]
        if kind == "two":
            a, b = self.count(n[2]), self.count(n[3])
            if isinstance(a, list) or isinstance(b, list):
                raise Later
            if n[1] == "&":
                return self.said(a) + self.said(b)
            if n[1] in self.LEVELS[0]:
                return self.same(n[1], a, b)
            a, b = self.num(a), self.num(b)
            if n[1] == "^":
                a = a ** b
                if isinstance(a, complex):
                    raise Fault("#NUM!")
                return a
            return a + b if n[1] == "+" else a - b if n[1] == "-" else a * b if n[1] == "*" else a / b
        return self.do(n[1], n[2])

    def do(self, f, given):
        if f in EXCELS:
            for g in given:
                self.count(g)
            raise Later
        if f == "TODAY":
            return float((datetime.date.today() - DAY0).days)
        if f == "IF":
            if not 2 <= len(given) <= 3:
                raise ValueError
            yes = self.count(given[0])
            if isinstance(yes, str):
                raise Fault("#VALUE!")
            return self.count(given[1]) if yes else self.count(given[2]) if len(given) == 3 else False
        if f == "IFERROR":
            try:
                return self.count(given[0])
            except (Fault, ZeroDivisionError, OverflowError):
                return self.count(given[1])
        if not given:
            raise ValueError
        a = [self.count(g) for g in given]
        if f in ("SUM", "AVERAGE", "MIN", "MAX", "COUNT", "MEDIAN", "COUNTA", "AND", "OR"):
            flat = [v for g in a if isinstance(g, list) for r in g for v in r]
            alone = [v for g in a if not isinstance(g, list) for v in [g]]
            if f == "COUNTA":
                return float(sum(v is not None for v in flat + alone))
            if f in ("AND", "OR"):
                yes = [bool(v) for v in flat if v is not None and not isinstance(v, str)] + [bool(self.num(v)) for v in alone]
                return all(yes) if f == "AND" else any(yes)
            l = [v for v in flat if isinstance(v, float)] + [self.num(v) for g, v in zip([g for g in given if g[0] != "range"], alone) if not (g[0] == "r" and not isinstance(v, float))]
            if f in ("SUM", "COUNT"):
                return float(sum(l) if f == "SUM" else len(l))
            if f == "MEDIAN":
                if not l:
                    raise Fault("#NUM!")
                l.sort()
                return (l[(len(l) - 1) // 2] + l[len(l) // 2]) / 2
            return sum(l) / len(l) if f == "AVERAGE" else (min if f == "MIN" else max)(l or [0.0])
        if f in ("SUMIF", "COUNTIF", "AVERAGEIF"):
            if not isinstance(a[0], list) or len(a) < 2 or isinstance(a[1], list):
                raise ValueError
            m = re.match(r"(<=|>=|<>|=|<|>)?(.*)", a[1], re.S) if isinstance(a[1], str) else None
            op, want = (m.group(1) or "=", m.group(2)) if m else ("=", a[1])
            if isinstance(want, str):
                n = number(want)
                n = serial(want) if n is None else n
                want = n if n is not None else want
            like = re.compile(re.escape(want).replace(r"\*", ".*").replace(r"\?", "."), re.I | re.S) if isinstance(want, str) and op in ("=", "<>") and want else None
            def fits(v):
                if like:
                    return (isinstance(v, str) and bool(like.fullmatch(v))) == (op == "=")
                if op not in ("=", "<>") and type(v) is not type(want):
                    return False
                return self.same(op, v, want) if v is not None or op == "<>" or want == "" else False
            other = a[2] if len(a) > 2 else a[0]
            if not isinstance(other, list):
                raise Later
            hits = [other[y][x] if y < len(other) and x < len(other[y]) else None for y, r in enumerate(a[0]) for x, v in enumerate(r) if fits(v)]
            l = [v for v in hits if isinstance(v, float)]
            return float(len(hits)) if f == "COUNTIF" else float(sum(l)) if f == "SUMIF" else sum(l) / len(l)
        if f == "SUMPRODUCT":
            if not all(isinstance(g, list) for g in a) or len({(len(g), len(g[0])) for g in a}) != 1:
                raise Later
            total = 0.0
            for lines in zip(*a):
                for vs in zip(*lines):
                    p = 1.0
                    for v in vs:
                        p *= v if isinstance(v, float) else 0.0
                    total += p
            return total
        if f == "VLOOKUP":
            if len(a) < 4 or a[3] or not isinstance(a[1], list) or isinstance(a[0], list):
                raise Later
            for r in a[1]:
                if r[0] is not None and self.same("=", r[0], a[0]):
                    if not 1 <= self.num(a[2]) <= len(r):
                        raise Fault("#REF!")
                    return r[int(self.num(a[2])) - 1]
            raise Fault("#N/A")
        if any(isinstance(g, list) for g in a):
            raise Later
        if f == "NOT":
            return not self.num(a[0])
        a = [self.num(v) for v in a]
        if f in ("ROUND", "ROUNDUP", "ROUNDDOWN"):
            how = {"ROUND": decimal.ROUND_HALF_UP, "ROUNDUP": decimal.ROUND_UP, "ROUNDDOWN": decimal.ROUND_DOWN}[f]
            places = int(a[1]) if len(a) > 1 else 0
            if abs(places) > 15 or abs(a[0]) > 1e15:
                return a[0]
            return float(decimal.Decimal(format(a[0], ".14g")).quantize(decimal.Decimal(1).scaleb(-places), rounding=how))
        if f in ("INT", "ABS", "SQRT"):
            if f == "SQRT" and a[0] < 0:
                raise Fault("#NUM!")
            return float(math.floor(a[0])) if f == "INT" else abs(a[0]) if f == "ABS" else a[0] ** 0.5
        if f == "MOD":
            return a[0] - a[1] * math.floor(a[0] / a[1])
        if f == "POWER":
            return self.count(("two", "^", ("n", a[0]), ("n", a[1])))
        if f in ("YEAR", "MONTH", "DAY", "EDATE"):
            if not 0 < a[0] < 2900000:
                raise Fault("#NUM!")
            d = DAY0 + datetime.timedelta(int(a[0]))
            if f != "EDATE":
                return float({"YEAR": d.year, "MONTH": d.month, "DAY": d.day}[f])
            y, m = divmod(d.year * 12 + d.month - 1 + int(a[1]), 12)
            last = (datetime.date(y + (m == 11), (m + 1) % 12 + 1, 1) - datetime.timedelta(1)).day
            return float((datetime.date(y, m + 1, min(d.day, last)) - DAY0).days)
        # Money over time, as Excel counts it: what goes out is below zero.
        def pay(rate, n, pv, fv=0.0, first=0.0):
            return -(pv + fv) / n if rate == 0 else -(pv * (1 + rate) ** n + fv) * rate / ((1 + rate * first) * ((1 + rate) ** n - 1))
        def worth(rate, n, each, pv=0.0, first=0.0):
            return -(pv + each * n) if rate == 0 else -(pv * (1 + rate) ** n + each * (1 + rate * first) * ((1 + rate) ** n - 1) / rate)
        try:
            if f == "PMT":
                return pay(*a)
            if f == "FV":
                return worth(*a)
            if f == "PV":
                rate, n, each, fv, first = (a + [0.0, 0.0])[:5]
                return -(fv + each * n) if rate == 0 else -(fv + each * (1 + rate * first) * ((1 + rate) ** n - 1) / rate) / (1 + rate) ** n
            if f in ("IPMT", "PPMT"):
                if len(a) > 5 and a[5]:
                    raise Later
                rate, k, n, pv, fv = (a + [0.0])[:5]
                each = pay(rate, n, pv, fv)
                part = worth(rate, k - 1, each, pv) * rate
                return part if f == "IPMT" else each - part
            rate, each, pv, fv, first = (a + [0.0, 0.0])[:5]   # NPER
            if rate == 0:
                return -(pv + fv) / each
            e = each * (1 + rate * first) / rate
            return math.log((e - fv) / (e + pv)) / math.log(1 + rate)
        except TypeError:
            raise ValueError


def written(f):
    """A formula in capitals, but not the words in it."""
    return "".join(p if k % 2 else p.upper() for k, p in enumerate(re.split(r'("(?:[^"]|"")*"|\'(?:[^\']|\'\')*\'!)', f.strip())))


def kept(v):
    """How a file keeps what came out of a formula: (its kind, the value)."""
    if isinstance(v, bool):
        return "b", str(int(v))
    return ("str", v) if isinstance(v, str) else ("", repr(float(v)))


def cell(at, v, head, sums, y, x, sign, codes, fine=False):
    """A number is a number, a day a day, and a sum (=SUM(B2:B9)) counts. Everything else is words. In a column of amounts
    each number shows the sign of the money; in a column with codes like 02139 every one stays as it was written."""
    if v is None or v == "":
        return ""
    if isinstance(v, bool):
        v = "yes" if v else "no"
    words = lambda w: '<c r="%s" t="inlineStr" %s><is><t xml:space="preserve">%s</t></is></c>' % (at, 's="1"' if head else "", clean(w.replace("**", "")))
    if head and isinstance(v, str) and not v.strip().startswith("="):
        return words(v)
    look = ' s="%d"' % sign if sign else ""
    if isinstance(v, str) and v.strip().startswith("="):
        try:
            kind, got = kept(sums.result(y, x))
        except Fault as e:
            kind, got = "e", str(e)
        except Later:
            kind, got = "", None
        except ValueError:
            return words(v)
        look = ' s="1"' if head else "" if kind or "COUNT(" in v.upper() else ' s="3"' if sums.date(y, x) else look or (' s="6"' if fine and (fine > 3 or isinstance(sums.result(y, x), float) and float(got) != round(float(got))) else "")
        return '<c r="%s"%s%s><f>%s</f>%s</c>' % (at, look, ' t="%s"' % kind if kind else "", clean(written(v)[1:]), "" if got is None else "<v>%s</v>" % clean(got))
    if codes:
        return words(str(v))
    n = number(v)
    if n is not None:
        look = ' s="1"' if head else look
        return '<c r="%s"%s><v>%s</v></c>' % (at, look, repr(n) if n != int(n) else int(n))
    v = str(v)
    try:
        if re.fullmatch(r"\d{4}-\d\d-\d\d", v.strip()):
            return '<c r="%s" s="3"><v>%d</v></c>' % (at, (datetime.date(*map(int, v.strip().split("-"))) - datetime.date(1899, 12, 30)).days)
    except ValueError:
        pass
    return words(v)


def fine(sums, c):
    """A column where long fractions come out (531.8473...) shows two places, but not one of small rates."""
    seen = []
    for y in range(len(sums.rows)):
        try:
            seen += [v for v in [sums.result(y, c)] if sums.formula(y, c) and isinstance(v, float)]
        except ValueError:
            pass
    return len(seen) if any(abs(v) >= 1 for v in seen) and any(v != round(v, 2) for v in seen) else 0


def told(sums, name=""):
    """What came out of the formulas (all, or the first and the last), which of them stand there as words, and numbers typed into many."""
    all_ = [(y, x) for y in range(len(sums.rows)) for x in range(len(sums.rows[y])) if sums.formula(y, x)]
    out, bad, typed = {}, [], {}
    rows = sorted({y for y, _ in all_})
    for y, x in all_:
        f, at = sums.formula(y, x), name + column(x) + str(y + 1)
        try:
            v = sums.result(y, x)
            v = round(v, 2) if isinstance(v, float) else v
        except Later:
            v = "counted by Excel when it opens"
        except Fault as e:
            v = str(e)
        except ValueError as e:
            bad.append("%s %s%s" % (at, f[:60], " (%s)" % e if str(e) else ""))
            continue
        if len(all_) <= 24 or y in rows[:1] + rows[-2:]:
            out[at] = v
        for n in set(re.findall(r"(?<![\w.$])\d+(?:\.\d+)?(?![\w.(])", re.sub(r'"[^"]*"', "", f))):
            if float(n) not in (0, 1, 2, 7, 10, 12, 24, 30, 52, 60, 100, 365, 1000):
                typed[n] = typed.get(n, 0) + 1
    return out, bad, sorted(n for n, k in typed.items() if k > 2)


def looks(rows, sums=None):
    """For the columns of a sheet: what counts its sums, which sign of money each shows, and which hold codes."""
    sums = sums or Sums(rows)
    below = [[str(r[c]).strip() for r in rows[1:] if c < len(r) and r[c] is not None] for c in range(max(len(r) for r in rows))]
    money = [{SIGNS[re.search("[$\u20ac\u00a3]", v).group()] for v in col if MONEY.fullmatch(v)} for col in below]
    signs = [m.pop() if len(m) == 1 else 0 for m in money]
    for c, col in enumerate(below):   # counted out of amounts, it is one too; a share of them (B2/B9) is none
        sums_ = [v.upper() for v in col if v.startswith("=")]
        if not signs[c] and sums_ and not any("COUNT(" in v or re.search(r"/\s*[$A-Z(]", v) for v in sums_):
            seen = {signs[x] for v in sums_ for ref in re.findall(r"\$?[A-Z]{1,2}\$?\d{1,6}", v) for x in [sums.at(ref)[1]] if x != c and x < len(signs)}
            signs[c] = seen.pop() if len(seen) == 1 else 0
    codes = [any(re.fullmatch(r"0\d+", v) for v in col) for col in below]
    return sums, signs, codes


def xlsx(sheets):
    parts, names, inner = [], [], []
    kind = "spreadsheetml.%s"
    book = {}
    book.update((name.lower(), Sums(rows, book)) for name, rows in sheets)
    for n, (name, rows) in enumerate(sheets, 1):
        sums, signs, codes = looks(rows, book[name.lower()])
        wide = [min(60, max([8] + [(14 if sums.formula(y, c) else len(str(r[c]))) + 2 for y, r in enumerate(rows) if c < len(r) and r[c] is not None])) for c in range(max(len(r) for r in rows))]
        small = [fine(sums, c) for c in range(len(wide))]
        data = "".join('<row r="%d">%s</row>' % (y, "".join(cell(column(x) + str(y), v, y == 1, sums, y - 1, x, signs[x], codes[x], small[x]) for x, v in enumerate(r))) for y, r in enumerate(rows, 1))
        parts.append(("xl/worksheets/sheet%d.xml" % n, kind % "worksheet", HEAD + '<worksheet xmlns="%s"><sheetViews><sheetView workbookViewId="0"%s><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>%s</cols><sheetData>%s</sheetData></worksheet>'
                      % (X, ' tabSelected="1"' if n == 1 else "", "".join('<col min="%d" max="%d" width="%d" customWidth="1"/>' % (c, c, w) for c, w in enumerate(wide, 1)), data)))
        names.append('<sheet name="%s" sheetId="%d" r:id="rId%d"/>' % (clean(name), n, n))
        inner.append(("rId%d" % n, "worksheet", "worksheets/sheet%d.xml" % n))
    shown = lambda s: clean('"%s"#,##0.00;-"%s"#,##0.00' % (s, s))
    look = lambda num, font: '<xf numFmtId="%d" fontId="%d" fillId="0" borderId="0" xfId="0"%s%s/>' % (num, font, ' applyNumberFormat="1"' if num else "", ' applyFont="1"' if font else "")
    styles = HEAD + ('<styleSheet xmlns="%s"><numFmts count="4"><numFmt numFmtId="164" formatCode="%s"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="166" formatCode="%s"/><numFmt numFmtId="167" formatCode="%s"/></numFmts>'
                     '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
                     '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7">%s</cellXfs></styleSheet>'
                     % (X, shown("$"), shown("\u20ac"), shown("\u00a3"), "".join(look(*l) for l in ((0, 0), (0, 1), (164, 0), (165, 0), (166, 0), (167, 0), (4, 0)))))
    parts.append(("xl/styles.xml", kind % "styles", styles))
    inner.append(("rId%d" % (len(sheets) + 1), "styles", "styles.xml"))
    return packed(package("xl/workbook.xml", kind % "sheet.main", parts, inner)
                  + [("xl/workbook.xml", HEAD + '<workbook xmlns="%s" xmlns:r="%s"><sheets>%s</sheets><calcPr calcId="0" fullCalcOnLoad="1"/></workbook>' % (X, REL, "".join(names)))])


def shown(rows):
    """The rows as they are seen in the Excel file: sums counted, amounts with their sign. (words, to the right side)"""
    sums, signs, codes = looks(rows)
    out = []
    for y, r in enumerate(rows):
        line = []
        for x, v in enumerate(r):
            if v is None or v == "" or y == 0 or isinstance(v, bool):
                line.append(({True: "yes", False: "no"}.get(v, "") if isinstance(v, bool) else str(v or ""), any(number(q[x]) is not None or str(q[x]).startswith("=") for q in rows[1:] if x < len(q) and q[x] not in (None, "")) and not codes[x]))
                continue
            n = None if codes[x] else number(v)
            if isinstance(v, str) and v.strip().startswith("="):
                try:
                    n = sums.result(y, x)
                    if isinstance(n, (str, bool)):
                        line.append((str(n).upper() if isinstance(n, bool) else n, False))
                        continue
                    if sums.date(y, x):
                        line.append((str(DAY0 + datetime.timedelta(int(n))), True))
                        continue
                except Fault as e:
                    line.append((str(e), True))
                    continue
                except ValueError:
                    pass
            if n is None:
                line.append((str(v), False))
            elif signs[x] and not (isinstance(v, str) and "COUNT(" in v.upper()):
                line.append(("%s%s%s" % ("-" if n < 0 else "", {k: s for s, k in SIGNS.items()}[signs[x]], format(abs(n), ",.2f")), True))
            else:
                line.append((format(n, ",.0f") if n == int(n) and abs(n) >= 10000 else "%d" % n if n == int(n) else ("%.2f" % n if isinstance(v, str) and v.startswith("=") else str(v)), True))
        out.append(line)
    return out


def short(text):
    """The words of a sign or a label: # makes a big line without a space after it too, and a number is never broken in two."""
    return re.sub(r"(?<=\d) (?=\d)", "\u00a0", re.sub(r"(?m)^(\s*#{1,3})(?=[^\s#\d])", r"\1 ", text))


BOX = re.compile(r"\s*(?:\u2610|\[ ?\])\s+(?=\S)")


def months(v):
    """A calendar as native/Paper.swift draws it, and what to tell of its special days. ValueError with words for the person."""
    v = json.loads(v) if isinstance(v, str) else v
    if not isinstance(v, dict):
        raise ValueError("Say with which month the calendar begins, like {\"from\": \"2027-01\"}.")
    at = re.fullmatch(r"(\d{4})(?:-(\d{1,2}))?(?:-\d{1,2})?", str(v.get("from") or "").strip())
    if not at or not 1 <= int(at.group(2) or 1) <= 12 or not 1900 <= int(at.group(1)) <= 2200:
        raise ValueError("Say with which month the calendar begins, like 2027-01.")
    year, month = int(at.group(1)), int(at.group(2) or 1)
    try:
        many = int(v.get("months") or 12)
    except (TypeError, ValueError):
        many = 12
    if not 1 <= many <= 24:
        raise ValueError("A calendar has 1 to 24 months.")
    last = (year * 12 + month - 1) + many - 1
    begins, after = datetime.date(year, month, 1), datetime.date((last + 1) // 12, (last + 1) % 12 + 1, 1)

    def when(t, y):
        m = re.fullmatch(r"(?:(\d{4})-)?(\d{1,2})-(\d{1,2})", str(t or "").strip().lstrip("-"))
        if not m:
            raise ValueError("I can't read the day %s. Hand me 2027-03-14, or 03-14 for every year." % t)
        y, mo, d = int(m.group(1) or y), int(m.group(2)), int(m.group(3))
        if (mo, d) == (2, 29) and not m.group(1) and (y % 4 or not y % 100 and y % 400):   # a birthday on a day that this year lacks
            d = 28
        try:
            return datetime.date(y, mo, d), bool(m.group(1))
        except ValueError:
            raise ValueError("There is no day %s." % t)
    marks, outside = [], []
    for x in (v.get("days") or [])[:400]:
        says = " ".join(str(x.get("says") or "").split())[:80] if isinstance(x, dict) else ""
        if not says:
            continue
        found = False
        for y in range(year - 1, after.year + 1):
            a, fixed = when(x.get("day"), y)
            b, set_ = when(x["until"], a.year) if x.get("until") else (a, True)
            if b < a:
                if set_:
                    raise ValueError("%s ends before it begins." % says)
                b = when(x["until"], a.year + 1)[0]   # from Christmas into the new year
            if a < after and b >= begins:
                marks.append((a, b, says))
                found = True
            if fixed:
                break
        if not found:
            outside.append("%s: %s" % (x.get("day"), says))
    marks.sort()
    out = {"year": year, "month": month, "months": many, "marks": [{"from": a.isoformat(), "to": b.isoformat(), "says": s} for a, b, s in marks]}
    if re.fullmatch(r"[A-Za-z]{2,3}([-_][A-Za-z]{2,4})?", str(v.get("language") or "")):
        out["language"] = v["language"]
    if str(v.get("week")).lower() in ("monday", "sunday", "saturday"):
        out["first"] = {"sunday": 1, "monday": 2, "saturday": 7}[str(v["week"]).lower()]
    tell = {"these days stand in it": ["%s %d %s: %s" % (DAYS[a.weekday()], a.day, a.strftime("%B %Y"), s) + (" (until %s %s)" % (DAYS[b.weekday()], b.isoformat()) if b > a else "") for a, b, s in marks[:40]]} if marks else {}
    if outside:
        tell["not in these months, left out"] = outside[:12]
    return out, tell


DAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")


def to_write_on(label):
    """Lines to write on, each on a line of its own and short: native/Paper.swift stretches them to the edge once the letters have their size."""
    out = []
    for line in label.split("\n"):
        if len(re.findall(r"_{4,}", line)) > 1:
            line = re.sub(r"(_{4,})[ \t,;|]+(?=\S)", r"\1\n", line)
        out.append(re.sub(r"_{4,}", "_" * 8, line))
    return "\n".join(out)


def paper(text, rows, title, letters=11, one=False, sign=False, photo=None, labels=None, sheet=0, scan=None, card=None, logo=False, color=None):
    """What native/Paper.swift draws."""
    out, counted = [], 0
    text = short(text) if sign else text
    for kind, n, what in blocks(text) if text.strip() else []:
        if kind == "table":
            right = [all(number(r[c].replace("**", "")) is not None for r in what[1:] if c < len(r) and r[c]) and len(what) > 1 for c in range(max(len(r) for r in what))]
            out.append({"k": "table", "rows": [[{"runs": pieces(c), "right": right[x]} for x, c in enumerate(r)] for r in what], **({"bare": True} if bare(what) else {})})
        elif kind in ("number", "first number"):
            counted = n if kind == "first number" else counted + 1
            out.append({"k": "item", "n": 0, "mark": "%d." % counted, "runs": pieces(what)})
        elif BOX.match(what) and kind in ("item", "line"):   # a box to tick stands in place of the dot
            out.append({"k": "item", "n": n if kind == "item" else 0, "mark": "\u2610", "runs": pieces(BOX.sub("", what))})
        else:
            out.append({"k": kind, "n": n, "runs": pieces(what)})
    if rows:
        out.append({"k": "table", "rows": [[{"runs": [(w, False, False)] if w else [], "right": r} for w, r in line] for line in shown(rows)]})
    return {"title": title, "blocks": out, "letters": letters, "one page": one, "sign": sign, **({"photo": photo} if photo else {}), **({"logo": True} if logo else {}), **({"color": color} if color else {}), **({"scan": scan} if scan else {}),
            **({"labels": [paper(to_write_on(l), [], "", sign=True)["blocks"] for l in labels], "on a sheet": sheet} if labels else {}),
            **({"card": {k: paper(w, [], "", sign=True)["blocks"] for k, w in card.items() if w.strip()}} if card else {})}


# --- slides ---

A = "http://schemas.openxmlformats.org/drawingml/2006/main"
P = "http://schemas.openxmlformats.org/presentationml/2006/main"
NAMES = 'xmlns:a="%s" xmlns:r="%s" xmlns:p="%s"' % (A, REL, P)
GROUP = ('<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/>'
         '<a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>')
SAME_COLORS = "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>"
COLORS = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" ' + " ".join('%s="%s"' % (c, c) for c in ["accent%d" % i for i in range(1, 7)] + ["hlink", "folHlink"])
WIDE, HIGH, EDGE = 12192000, 6858000, 838200
TOP, TEXT = (EDGE, 420000, WIDE - 2 * EDGE, 1000000), (EDGE, 1600000, WIDE - 2 * EDGE, 4550000)


MOVING = (".mov", ".mp4", ".m4v")
MAILS = 17_000_000   # what most mail programs still take, once it is wrapped up for the way
_WHEN = r"(\d+(?::\d\d){1,2}(?:\.\d+)?|\d+(?:\.\d+)?)\s*(?:s|sec|seconds?)?"
A_PART = re.compile(r"(?i)(.+\.(?:mov|mp4|m4v))[\s,;(]+(?:from\s+)?%s\s*(?:-|\u2013|to|until|till)\s*(?:%s|(?:the\s+)?end)\s*\)?" % (_WHEN, _WHEN))


def under(given, heard=lambda: ""):
    """Subtitles: [[from, to, words]] out of lines like "0:12-0:16 Now Ben tries it", or of what was heard; long ones in short pieces, each for its share of the time."""
    given = "\n".join(map(str, given)) if isinstance(given, list) else str(given or "")
    lines = given if re.search(r"\d:\d\d", given) else heard()
    out, second = [], lambda t: sum(float(x) * 60 ** n for n, x in enumerate(reversed(t.replace(",", ".").split(":"))))
    for line in lines.split("\n"):
        m = re.match(r"\s*\[?(\d+(?::\d\d){1,2}(?:[.,]\d+)?)\s*(?:-+>?|\u2013|to)\s*(\d+(?::\d\d){1,2}(?:[.,]\d+)?)\]?[:\s]+(\S.*)", line)
        if not m or second(m.group(2)) <= second(m.group(1)):
            continue
        a, b, words = second(m.group(1)), second(m.group(2)), m.group(3).split()
        parts = [[]]
        for w in words:   # a new piece at the end of a sentence, or when it is long enough to read
            now = " ".join(parts[-1])
            if now and (len(now) + len(w) > 84 or len(now) > 24 and now[-1] in ".!?"):
                parts.append([])
            parts[-1].append(w)
        parts = [" ".join(p) for p in parts]
        whole, at = sum(map(len, parts)), a
        for p in parts:
            to = at + (b - a) * len(p) / whole
            out.append([round(at, 2), round(to, 2), p])
            at = to
    return out


def part_of(name):
    """"ben.mov 0:12-0:20" -> ("ben.mov", [12.0, 20.0]); a name alone -> (name, [])."""
    m = A_PART.fullmatch(name.strip())
    if not m:
        return name, []
    second = lambda t: sum(float(x) * 60 ** n for n, x in enumerate(reversed(t.split(":"))))
    return m.group(1).strip(), [second(m.group(2))] + ([second(m.group(3))] if m.group(3) else [])
SOUNDS = (".mp3", ".m4a", ".wav", ".aif", ".aiff", ".aac", ".caf", ".flac")
OWN_VOICE = re.compile(r"\[voice:\s*(.+?)\s*\]", re.I)


def slide_plan(text):
    """[(title, [(level, words)], rows, notes)]: a # begins a slide; what does not fit goes on to one more of the same name."""
    plan = []
    for line in text.replace("\r\n", "\n").split("\n"):
        head = re.match(r"\s*#{1,6}(?:\s+(.*)|\s*$)", line)   # one with no words: a slide without a title
        note = re.match(r"(?i)\s*(?:\*\*)?(?:speaker )?notes?:(?:\*\*)?\s*(.*)", line)
        if head or re.fullmatch(r"\s*(-{3,}|\*{3,})\s*", line):
            if head:
                plan.append([(head.group(1) or "").strip().strip("*"), [], [], [], False, []])
            continue
        if not line.strip():
            continue
        if not plan:
            plan.append(["", [], [], [], False, []])
        now = plan[-1]
        photo = re.fullmatch(r"(?i)\s*!?\[(?:photo|picture|image|video|film|clip|movie):?\s*(.+?)\s*\]\s*", line)
        if photo:
            now[5].append(photo.group(1))
        elif OWN_VOICE.fullmatch(line.strip()):   # for a film; it stands with what is spoken there
            now[3].insert(0, line.strip())
        elif note:
            now[3] += [note.group(1)] if note.group(1).strip() else []
            now[4] = True   # what follows is spoken too
        elif now[4]:
            now[3].append(line.strip())
        elif line.strip().startswith("|") and line.count("|") > 1:
            if not re.fullmatch(r"[\s|:-]+", line):
                now[2].append(cells(line))
        else:
            bare = line.expandtabs(4)
            item = re.match(r"\s*(?:[-*\u2022]|\d+[.)])\s+(.+)", bare)
            now[1].append((1 if item and len(bare) - len(bare.lstrip()) >= 2 else 0, (bare if not item or re.match(r"\s*\d", bare) else item.group(1)).strip(), bool(item)))
    out = []
    for title, lines, rows, notes, _, photos in plan:
        letters = 32 if photos else 62   # beside a photo half as many stand in a line
        parts, room, now = [], 0, []
        for l in lines:
            need = 1 + len(l[1]) // letters
            if now and room + need > 12:
                parts.append(now)
                room, now = 0, []
            room, now = room + need, now + [l]
        parts = [(p, []) for p in parts + ([now] if now else [])]
        for i in range(1, max(len(rows), 2) if rows else 0, 11):
            parts.append(([], rows[:1] + rows[i:i + 11]))
        for n, (l, r) in enumerate(parts or [([], [])]):
            shows = photos[n:n + 1] if not r else []
            out.append((title + (" (%d)" % (n + 1) if n and title else ""), l, r, "\n".join(notes) if n == 0 else "", shows[0] if shows else None))
        for p in photos[len(parts or [0]) if not rows else 0:]:   # more photos than places: each on a slide of its own
            out.append(("", [], [], "", p))
    return out


def opens(n, many, title, lines, rows):
    """Whether a slide stands in full color: the first one, and a last one that only says goodbye."""
    listed = any(item for _, _, item in lines)
    return bool(title and not rows and len(lines) <= 2 and all(len(w) < 120 for _, w, _ in lines) and (n == 1 and (not listed or many > 1 and len(lines) == 1) or n == many > 2 and lines and not listed))


def on_paper(plan, photos):
    """Slides for native/Slides.swift; `photos` from the name of one to its place."""
    out = []
    for n, (title, lines, rows, _, photo) in enumerate(plan, 1):
        wide = max(map(len, rows)) if rows else 0
        right = [x > 0 and len(rows) > 1 and all(MONEY.fullmatch(w) or NUMBER.fullmatch(w) or w in ("", "-") for w in (str(r[x]).replace("*", "").strip() for r in rows[1:] if x < len(r))) for x in range(wide)]
        out.append({"title": pieces(title) if title else [], "opening": opens(n, len(plan), title, lines, rows), "lines": [{"level": l, "runs": pieces(w), "item": i} for l, w, i in lines],
                    "rows": [[pieces(str(w)) for w in r] for r in rows], "right": right, **({"bare": True} if rows and bare(rows) else {}), **({"photo": photos[photo], **({"clip": True, "part": part_of(photo)[1]} if photos[photo].lower().endswith(MOVING) else {})} if photo else {})})
    return out


def said(line, look=""):
    return "".join('<a:r><a:rPr lang="en-US"%s%s dirty="0"%s<a:t>%s</a:t></a:r>' % (' b="1"' if b else "", ' i="1"' if i else "", ">%s</a:rPr>" % look if look else "/>", clean(w)) for w, b, i in pieces(line))


def box(n, name, ph, paras, at=None, fit=""):
    place_ = '<a:xfrm><a:off x="%d" y="%d"/><a:ext cx="%d" cy="%d"/></a:xfrm>' % at if at else ""
    return ('<p:sp><p:nvSpPr><p:cNvPr id="%d" name="%s"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph %s/></p:nvPr></p:nvSpPr><p:spPr>%s</p:spPr><p:txBody>%s<a:lstStyle/>%s</p:txBody></p:sp>'
            % (n, name, ph, place_, fit or "<a:bodyPr/>", paras or '<a:p><a:endParaRPr lang="en-US"/></a:p>'))


def slide_table(rows, n):
    wide = max(len(r) for r in rows)
    top = -1 if bare(rows) else 0   # the row that heads it
    rows = [list(r) + [""] * (wide - len(r)) for r in rows]
    most = [min(max(len(str(r[x])) for r in rows) + 3, 40) for x in range(wide)]
    full = min(TEXT[2], max(sum(most) * 150000, TEXT[2] // 2))
    widths = [full * m // sum(most) for m in most]
    right = [x > 0 and len(rows) > 1 and all(MONEY.fullmatch(w) or NUMBER.fullmatch(w) or w in ("", "-") for w in (str(r[x]).replace("*", "").strip() for r in rows[1:])) for x in range(wide)]
    line = lambda side, c: '<a:ln%s w="%d">%s</a:ln%s>' % (side, 9525 if c else 0, '<a:solidFill><a:schemeClr val="%s"/></a:solidFill>' % c if c else "<a:noFill/>", side)
    out = ""
    for y, r in enumerate(rows):
        out += '<a:tr h="400000">'
        for x, w in enumerate(r):
            look = '<a:solidFill><a:schemeClr val="%s"/></a:solidFill>' % ("bg1" if y == top else "tx1")
            words = said(str(w), look).replace('lang="en-US"', 'lang="en-US" sz="1800"').replace(' b="1"', "")
            words = words.replace('sz="1800"', 'sz="1800" b="1"') if y == top or "**" in str(w) else words
            out += ('<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="%s"/>%s<a:endParaRPr lang="en-US" sz="1800"/></a:p></a:txBody><a:tcPr anchor="ctr">%s%s</a:tcPr></a:tc>'
                    % ("r" if right[x] else "l", words, line("L", "") + line("R", "") + line("T", "") + line("B", "bg2"),
                       '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>' if y == top else "<a:noFill/>"))
        out += "</a:tr>"
    return ('<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="%d" name="Table"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="%d" y="%d"/>'
            '<a:ext cx="%d" cy="%d"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="%d"/><a:tblGrid>%s</a:tblGrid>%s</a:tbl></a:graphicData></a:graphic></p:graphicFrame>'
            % (n, TEXT[0], TEXT[1], sum(widths), 400000 * len(rows), top + 1, "".join('<a:gridCol w="%d"/>' % w for w in widths), out))


def shown_in(photo, at, name):
    """A photo in its place on a slide, cut to it from the middle where it has another shape."""
    (w, h), want = dots(photo), at[2] / at[3]
    over, high = max(0, 1 - want * h / w), max(0, 1 - w / want / h)
    return ('<p:pic><p:nvPicPr><p:cNvPr id="7" name="Photo" descr="%s"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:srcRect l="%d" t="%d" r="%d" b="%d"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
            '<p:spPr><a:xfrm><a:off x="%d" y="%d"/><a:ext cx="%d" cy="%d"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
            % ((clean(name).replace('"', "&quot;"),) + (int(over * 5e4), int(high * 5e4)) * 2 + tuple(at)))


def pptx(text, color=None, photos=None):
    """`photos`: from the name in [photo: ...] and the shape of its place to the bytes of a JPG or PNG."""
    links = lambda *l: HEAD + '<Relationships xmlns="%s/relationships">%s</Relationships>' % (PKG, "".join('<Relationship Id="rId%d" Type="%s/%s" Target="%s"/>' % (i, REL, k, t) for i, (k, t) in enumerate(l, 1)))
    fill = lambda c: '<a:solidFill><a:schemeClr val="%s"/></a:solidFill>' % c
    tree = lambda inner, name="", bg="": "<p:cSld%s>%s<p:spTree>%s%s</p:spTree></p:cSld>" % (' name="%s"' % name if name else "", bg, GROUP, inner)
    number_ = lambda n, at=None: box(n, "Number", 'type="sldNum" sz="quarter" idx="12"', '<a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>%s</a:t></a:fld><a:endParaRPr lang="en-US"/></a:p>', at)
    some = "<a:p>%s</a:p>"
    # the look: a calm green for titles, dark words on white
    ink, pale = PAINTS.get(color, ("1E6B4C", "D9E2DD"))
    colors = [("dk1", "1F2421"), ("lt1", "FFFFFF"), ("dk2", "33413A"), ("lt2", pale), ("accent1", ink), ("accent2", "C8743B"), ("accent3", "7C8B84"), ("accent4", "D9A441"), ("accent5", "3E7CB1"), ("accent6", "6BA368"), ("hlink", ink), ("folHlink", "7C8B84")]
    font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>'
    plain = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
    theme = HEAD + ('<a:theme xmlns:a="%s" name="Calm"><a:themeElements><a:clrScheme name="Calm">%s</a:clrScheme><a:fontScheme name="Calm"><a:majorFont>%s</a:majorFont><a:minorFont>%s</a:minorFont></a:fontScheme><a:fmtScheme name="Calm"><a:fillStyleLst>%s</a:fillStyleLst>'
                    '<a:lnStyleLst>%s</a:lnStyleLst><a:effectStyleLst>%s</a:effectStyleLst><a:bgFillStyleLst>%s</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>'
                    % (A, "".join('<a:%s><a:srgbClr val="%s"/></a:%s>' % (n, v, n) for n, v in colors), font, font, plain * 3, ('<a:ln w="9525">%s</a:ln>' % plain) * 3, "<a:effectStyle><a:effectLst/></a:effectStyle>" * 3, plain * 3))
    level = lambda n, size: ('<a:lvl%dpPr marL="%d" indent="-285750" algn="l"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="%d"/></a:spcBef><a:buClr><a:schemeClr val="accent1"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="\u2022"/>'
                             '<a:defRPr sz="%d">%s<a:latin typeface="+mn-lt"/></a:defRPr></a:lvl%dpPr>' % (n, 285750 + 457200 * (n - 1), 1000 if n == 1 else 500, size, fill("tx1"), n))
    styles = ('<p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:buNone/><a:defRPr sz="3600" b="1">%s<a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>%s</p:bodyStyle><p:otherStyle/></p:txStyles>'
              % (fill("accent1"), level(1, 2400) + level(2, 2000)))
    foot = (WIDE - EDGE - 1200000, 6300000, 1200000, 340000)
    small = number_(9, foot).replace("<a:lstStyle/>", '<a:lstStyle><a:lvl1pPr algn="r"><a:defRPr sz="1200">%s</a:defRPr></a:lvl1pPr></a:lstStyle>' % fill("accent3")) % "\u2039#\u203a"
    master = HEAD + ('<p:sldMaster %s>%s<p:clrMap %s/><p:sldLayoutIdLst>%s</p:sldLayoutIdLst>%s</p:sldMaster>' % (
        NAMES, tree(box(2, "Title", 'type="title"', some % said("Title"), TOP, '<a:bodyPr anchor="b"><a:normAutofit/></a:bodyPr>') + box(3, "Text", 'type="body" idx="1"', some % said("Text"), TEXT, "<a:bodyPr><a:normAutofit/></a:bodyPr>") + small,
                    bg="<p:bg><p:bgPr>%s<a:effectLst/></p:bgPr></p:bg>" % fill("bg1")),
        COLORS, "".join('<p:sldLayoutId id="%d" r:id="rId%d"/>' % (2147483649 + i, 1 + i) for i in range(3)), styles))
    first = box(2, "Title", 'type="ctrTitle"', some % said("Title"), (EDGE, 1700000, WIDE - 2 * EDGE, 1700000), '<a:bodyPr anchor="b"><a:normAutofit/></a:bodyPr>').replace("<a:lstStyle/>", '<a:lstStyle><a:lvl1pPr><a:defRPr sz="5400"/></a:lvl1pPr></a:lstStyle>')
    first += box(3, "Under the title", 'type="subTitle" idx="1"', some % said("Text"), (EDGE, 3600000, WIDE - 2 * EDGE, 1300000)).replace("<a:lstStyle/>", '<a:lstStyle><a:lvl1pPr marL="0" indent="0"><a:buNone/><a:defRPr sz="2400">%s</a:defRPr></a:lvl1pPr></a:lstStyle>' % fill("dk2").replace("dk2", "tx2"))
    layouts = [("title", "Title", first), ("obj", "Title and text", box(2, "Title", 'type="title"', some % said("Title")) + box(3, "Text", 'idx="1"', some % said("Text")) + number_(4) % "\u2039#\u203a"),
               ("titleOnly", "Title only", box(2, "Title", 'type="title"', some % said("Title")) + number_(4) % "\u2039#\u203a")]
    more, rels = [("ppt/slideMasters/slideMaster1.xml", "presentationml.slideMaster", master), ("ppt/theme/theme1.xml", "theme", theme)], []
    rels.append(("ppt/slideMasters/_rels/slideMaster1.xml.rels", links(*[("slideLayout", "../slideLayouts/slideLayout%d.xml" % i) for i in (1, 2, 3)], ("theme", "../theme/theme1.xml"))))
    for i, (kind, name, inner) in enumerate(layouts, 1):
        more.append(("ppt/slideLayouts/slideLayout%d.xml" % i, "presentationml.slideLayout", HEAD + '<p:sldLayout %s type="%s" preserve="1">%s%s</p:sldLayout>' % (NAMES, kind, tree(inner, name), SAME_COLORS)))
        rels.append(("ppt/slideLayouts/_rels/slideLayout%d.xml.rels" % i, links(("slideMaster", "../slideMasters/slideMaster1.xml"))))
    plan, media = slide_plan(text), []
    whole, half = (0, 0, WIDE, HIGH), (WIDE * 54 // 100, 0, WIDE - WIDE * 54 // 100, HIGH)
    white = fill("bg1")
    # Even, not a fade: the previews of a Mac paint a fade in solid black.
    band = lambda y: ('<p:sp><p:nvSpPr><p:cNvPr id="8" name="Behind the words"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="%d"/><a:ext cx="%d" cy="%d"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
                      '<a:solidFill><a:srgbClr val="000000"><a:alpha val="45000"/></a:srgbClr></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>' % (y, WIDE, HIGH - y))
    for n, (title, lines, rows, notes, photo) in enumerate(plan, 1):
        listed = any(item for _, _, item in lines)
        opening = opens(n, len(plan), title, lines, rows)
        alone = photo and (opening or not lines)   # the photo fills the slide, the title stands on it
        look = white if opening or alone else ""
        para = lambda l: '<a:p>%s%s</a:p>' % ('<a:pPr lvl="1"/>' if l[0] else "" if opening or l[2] or not listed and len(lines) > 1 else '<a:pPr marL="0" indent="0"><a:buNone/></a:pPr>', said(l[1], look))
        need = sum(1 + len(w) // (32 if photo else 62) for _, w, _ in lines)
        fit = "<a:bodyPr>%s</a:bodyPr>" % ('<a:normAutofit fontScale="%d000"/>' % (85 if need < 11 else 75) if need > 8 else "<a:normAutofit/>")
        inner = box(2, "Title", 'type="%s"' % ("ctrTitle" if opening else "title"), some % said(title, look) if title else "", (EDGE, 3800000, WIDE - 2 * EDGE, 1400000) if opening and photo else None if not photo else (EDGE, 5500000, WIDE - 2 * EDGE, 1000000) if alone else (EDGE, TOP[1], half[0] - EDGE - 300000, TOP[3]))
        layout = 1 if opening else 3 if rows else 2
        if rows:
            inner += slide_table(rows, 3)
        elif not opening or lines:
            inner += box(3, "Text", 'type="subTitle" idx="1"' if opening else 'idx="1"', "".join(map(para, lines)), (EDGE, TEXT[1], half[0] - EDGE - 300000, TEXT[3]) if photo and not opening else (EDGE, 5300000, WIDE - 2 * EDGE, 900000) if photo else None, "" if opening else fit)
        inner += "" if opening or photo else number_(4) % n
        if photo:
            shown = photos(photo, whole[2] / whole[3] if alone else half[2] / half[3])
            media.append(("ppt/media/image%d.%s" % (n, "png" if shown[:1] == b"\x89" else "jpg"), shown))
            inner = shown_in(shown, whole if alone else half, photo) + (band(3700000 if opening else 5450000) if alone and title else "") + inner
        ground = "<p:bg><p:bgPr>%s<a:effectLst/></p:bgPr></p:bg>" % fill("accent1") if opening else ""
        more.append(("ppt/slides/slide%d.xml" % n, "presentationml.slide", HEAD + "<p:sld %s>%s%s</p:sld>" % (NAMES, tree(inner, bg=ground), SAME_COLORS)))
        rels.append(("ppt/slides/_rels/slide%d.xml.rels" % n, links(("slideLayout", "../slideLayouts/slideLayout%d.xml" % layout), *([("image", "../media/" + media[-1][0].split("/")[-1])] if photo else []), *([("notesSlide", "../notesSlides/notesSlide%d.xml" % n)] if notes else []))))
        if notes:
            page = '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>'
            page += box(3, "Notes", 'type="body" idx="1"', "".join(some % said(w) for w in notes.split("\n")))
            more.append(("ppt/notesSlides/notesSlide%d.xml" % n, "presentationml.notesSlide", HEAD + "<p:notes %s>%s%s</p:notes>" % (NAMES, tree(page), SAME_COLORS)))
            rels.append(("ppt/notesSlides/_rels/notesSlide%d.xml.rels" % n, links(("notesMaster", "../notesMasters/notesMaster1.xml"), ("slide", "../slides/slide%d.xml" % n))))
    spoken = any(s[3] for s in plan)
    if spoken:
        page = ('<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm>'
                '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp>')
        page += box(3, "Notes", 'type="body" sz="quarter" idx="3"', some % said("Notes"), (685800, 4400550, 5486400, 3600450))
        more += [("ppt/notesMasters/notesMaster1.xml", "presentationml.notesMaster", HEAD + "<p:notesMaster %s>%s<p:clrMap %s/></p:notesMaster>" % (NAMES, tree(page, bg='<p:bg><p:bgPr>%s<a:effectLst/></p:bgPr></p:bg>' % fill("bg1")), COLORS)), ("ppt/theme/theme2.xml", "theme", theme)]
        rels.append(("ppt/notesMasters/_rels/notesMaster1.xml.rels", links(("theme", "../theme/theme2.xml"))))
    last = 2 + len(plan)
    show = HEAD + ('<p:presentation %s saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>%s<p:sldIdLst>%s</p:sldIdLst><p:sldSz cx="%d" cy="%d"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>' % (
        NAMES, '<p:notesMasterIdLst><p:notesMasterId r:id="rId%d"/></p:notesMasterIdLst>' % (last + 1) if spoken else "", "".join('<p:sldId id="%d" r:id="rId%d"/>' % (255 + n, 1 + n) for n in range(1, len(plan) + 1)), WIDE, HIGH))
    inner = [("rId1", "slideMaster", "slideMasters/slideMaster1.xml")] + [("rId%d" % (1 + n), "slide", "slides/slide%d.xml" % n) for n in range(1, len(plan) + 1)] + [("rId%d" % last, "theme", "theme/theme1.xml")]
    inner += [("rId%d" % (last + 1), "notesMaster", "notesMasters/notesMaster1.xml")] if spoken else []
    return packed(package("ppt/presentation.xml", "presentationml.presentation.main", more, inner) + [("ppt/presentation.xml", show)] + rels + media), len(plan)


def program():
    # Only OpenRappter's own program, named by itself. Never whatever else shares the name.
    p = os.environ.get("OPENRAPPTER_BIN")
    if p and os.path.isfile(p):
        return p
    try:
        with open(os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.expanduser("~/.openrappter"), "program"), encoding="utf-8") as f:
            p = f.read().strip()
    except OSError:
        return None
    return p if os.path.isfile(p) else None


def handed():
    """The files the person gave this raptr and those made for them, by the names ReadFile uses (the file beside this one knows them)."""
    m = beside("change_file_agent.py")
    try:
        return m.files_here()
    except Exception:
        return {}


def beside(name):
    """The ability in the file beside this one, for what it knows."""
    try:
        spec = importlib.util.spec_from_file_location("openrappter_" + name[:-3], os.path.join(os.path.dirname(os.path.abspath(__file__)), name))
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        return m
    except Exception:
        return None


LISTEN = 200000   # letters, about three hours


def which_pages(given):
    """The pages of "1-3, 5", or None when that says nothing."""
    which = []
    for part in re.split(r"[,;\s]+", re.sub(r"\s*[-\u2013]\s*", "-", str(given or "").strip())):
        m = re.fullmatch(r"(\d{1,4})(?:-(\d{1,4}))?", part)
        if part and not m:
            return None
        if m:
            a, b = int(m.group(1)), int(m.group(2) or m.group(1))
            which += range(a, b + 1) if a <= b else range(a, b - 1, -1)
    return which


PICTURES = (".jpg", ".jpeg", ".png", ".heic", ".heif", ".tif", ".tiff", ".webp", ".gif", ".bmp")


def page_list(given):
    """What the AI hands over as pages: [{"path", "pages"}] in order, or the words that say what is wrong."""
    given = json.loads(given) if isinstance(given, str) and given.strip().startswith("[") else given
    out, files = [], handed()
    for g in given if isinstance(given, list) else [given]:
        g = {"file": g} if isinstance(g, str) else g if isinstance(g, dict) else {}
        name = str(g.get("file") or "").strip()
        path = files.get(name.lower())
        if not path:
            return "I have no file '%s'. There are: %s." % (name[:80], "; ".join(os.path.basename(p) for p in files.values())[:600] or "none")
        ending = os.path.splitext(path)[1].lower()
        if ending != ".pdf" and ending not in PICTURES:
            return "Pages come from photos and PDFs. '%s' is neither: make a PDF with its words as text first." % name[:80]
        which = which_pages(g.get("pages"))
        if which is None:
            return "Say pages like 1-3, 5."
        out.append({"path": path, "pages": which if ending == ".pdf" else []})
    return out or "Say which files, in order."


def megabytes(n):
    return "%.1f MB" % (n / 1e6) if n >= 1e5 else "%d KB" % max(1, round(n / 1e3))


def read_rows(given):
    """Rows as the AI may hand them: a list of lists, a list of {"name": value}, or that as text."""
    if isinstance(given, str):
        given = json.loads(given)
    if not isinstance(given, list) or not given:
        return []
    if all(isinstance(r, dict) for r in given):
        names = list(dict.fromkeys(k for r in given for k in r))
        given = [names] + [[r.get(k) for k in names] for r in given]
    return [[c if isinstance(c, (int, float, bool, type(None))) else str(c) for c in r] for r in given if isinstance(r, list) and r]


def wanted(name, ending):
    """The name a file gets when no other has it."""
    stem = "".join(c if c.isalnum() or c in " ._-\u2019" else " " for c in re.sub(r"(?i)\.(docx?|xlsx?|pptx?|pdf|csv|tsv|txt|md|jpe?g|zip|mp4|mov|m4v|m4a)$", "", re.sub(r"(?<=\w)['`\u2018](?=\w)", "\u2019", str(name or "").strip())))
    stem = " ".join(stem.split()).strip(". ")[:80].strip(". ") or "My file"
    if stem.split(".")[0].upper() in {"CON", "PRN", "AUX", "NUL"} | {k + str(n) for k in ("COM", "LPT") for n in range(1, 10)}:
        stem = "My " + stem
    return stem + "." + ending


def place(name, ending):
    """A new file beside no other of its name, where everything lies that is made for the person to look at (src/forms.rs)."""
    folder = os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.expanduser("~/.openrappter"), "given", "filled")
    os.makedirs(folder, mode=0o700, exist_ok=True)
    stem = wanted(name, ending)[:-len(ending) - 1]
    n = 1
    while True:
        to = os.path.join(folder, stem + (" %d" % n if n > 1 else "") + "." + ending)
        try:
            return to, os.open(to, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
        except FileExistsError:
            n += 1


class MakeFileAgent(BasicAgent):
    def __init__(self):
        self.name = "MakeFile"
        self.metadata = {
            "name": self.name,
            "description": (
                "Make a file for the person when they want one: a letter or a text as a Word file, a table or a list of amounts as an Excel file, slides as a PowerPoint file, a letter or a table as a PDF to hand on, one PDF out of photos and other PDFs, photos as JPG or smaller, a film cut or made smaller, plain text, a text read aloud as a sound file. "
                "It stands under your answer and opens with one press, so give no path, and don't repeat all of it in your answer. "
                "To change one, make it again whole; the older one stays. It does not fill in a form they gave you (FillForm does), nor change a file of theirs."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "kind": {"type": "string", "enum": ["word", "excel", "powerpoint", "pdf", "jpg", "text", "sound", "film"], "description": "film: `text` written as for powerpoint, a photo on most slides, becomes a film of them (photos that move slowly, soft changes), with `music`: for a little film from photos. A short film they gave you goes in the same way, [video: its name], and plays there with its own sound; [video: its name 0:12-0:20] only that part of it (ReadFile tells what is when). To cut a part out of one film, or make it small for a mail, never `text`: its name in `pages` (the part there as 0:12-0:20), with `small`; it keeps its own shape. sound: a voice of this computer reads `text`, or the files in `pages`, into a file to listen to. For a file always `pages`, never its words as text."},
                    "name": {"type": "string", "description": "What it is called, like 'Letter to the landlord'."},
                    "for_later": {"type": "boolean", "description": "True when they want to look at it later and say yes then: \"so I can approve it when I'm back\", \"leave it for me\". It then waits under For you until they press Good."},
                    "text": {"type": "string", "description": "For word, pdf and text: all of it, as it shall stand there. In Word and PDF # makes a heading, - and 1. a list, **bold**, | a | b | a table, and [new page] alone on a line begins a page (answers to a test: always on a page of their own). For powerpoint: each # begins a slide with its title, under it a few short - lines or a | a | b | table; the first slide only a title and one line. 'Notes: ' and what follows is what the speaker says, not shown. A line [photo: name.jpg] puts a photo they gave you on that slide: beside its lines, or over all of it when there are none (its title then stands on it); under the first title behind that. For photos shown as slides: one on each, few words."},
                    "rows": {"type": "array", "items": {"type": "array", "items": {"type": ["string", "number", "null"]}},
                             "description": "For excel, and for a table in a pdf (under the text, if there is any): the rows, the first with the names of the columns. Amounts as numbers or like $12.50, days like 2027-05-15. A sum as =SUM(B2:B9), so that it goes on counting; =IF, =ROUND, =PMT, =SUMIF, =VLOOKUP and other plain ones too, names in English, commas between. What they may want to change (a rate, an amount, a price) stands once in a cell of its own beside the table, and formulas point at it like $H$1."},
                    "pages": {"type": "array", "items": {"type": "object", "properties": {"file": {"type": "string", "description": "A photo, a PDF or a film, by its name."}, "pages": {"type": "string", "description": "Only these of a PDF, like 1-3, 5; of a film the part, like 0:12-0:20."}}, "required": ["file"]},
                              "description": "For a pdf made of photos (each a page, cut out and set straight) and of other PDFs, in place of text: in the order they shall have. Joins, takes out and reorders; one file alone with `small` makes it smaller. With kind jpg: photos of any kind (iPhone's HEIC too), and pages of a PDF, each as a JPG of its own. Look at the photos first (ReadFile) to get the order right."},
                    "letters": {"type": "integer", "description": "For word and pdf: how big the letters are, in points. 11 when left out; 18 or more for large print. Everything grows with it, so never make headings of plain words to get them big."},
                    "as_slides": {"type": "boolean", "description": "For pdf: slides, with `text` written as for powerpoint (its [photo: ...] lines too) and `color`: for somebody without PowerPoint, or a phone. Slides you made before: the same text and color again, never photos made for it."},
                    "music": {"type": "string", "description": "For film: a piece of music they gave you, by its name. You have none of your own: without it the film is silent; say that they can hand you one. While somebody speaks it plays softly."},
                    "read_aloud": {"type": "boolean", "description": "For film: a voice of this computer tells it, when they want it told or read to somebody. It reads the words of each slide, or what stands behind 'Notes: ' on it: write there what one would tell, one or two sentences, only what they told you or what the photo shows: it is their life, add nothing to it. When they gave you recordings of their own voice for it, listen to each first, put [voice: its name] alone on a line of the slide it belongs to, and it plays there."},
                    "stands": {"type": "boolean", "description": "For film: upright, for a phone, a status or a story."},
                    "seconds": {"type": "integer", "description": "For film: how long all of it shall last, when they say so. Left out, each slide stays as long as it takes to read."},
                    "one_page": {"type": "boolean", "description": "For pdf: all of it on one page, for a card, a list or a chart for the fridge (boxes to tick as \u2610; a chart fills the sheet, a long list gets two columns): with `letters` at most that big, smaller when it must be."},
                    "color": {"type": "string", "enum": ["green", "blue", "orange", "rose", "violet"], "description": "For powerpoint: the one that suits it. For pdf and word: always for what hangs on a wall or lies in a kitchen (a plan, a recipe, a list, a chart, a how-to, a sign for a party): headings in that color, a friendlier letter. Never for letters, bills, contracts, school tests and what goes to an office."},
                    "sign": {"type": "boolean", "description": "For pdf: always for a sign or a poster, with a photo or without: few words, read from afar. They fill one sheet, in its middle; # makes a line the biggest. Only what shall be read, no note beside it."},
                    "photo": {"type": "string", "description": "For pdf and word, with text: one photo they gave you, by its name, to stand large over the words, as on a poster."},
                    "logo": {"type": "string", "description": "For pdf and word, with text: the logo they gave you, by its name. It stands small at the top left, as on an invoice or a letter."},
                    "labels": {"type": "array", "items": {"type": "string"}, "description": "For pdf, in place of text: small ones to cut out, several on a sheet: labels for jars, name cards, place cards, small flyers. The words of each, # for its big line; one alone is repeated until the sheet is full. All get letters of one size. `photo` stands in each."},
                    "on_a_sheet": {"type": "integer", "description": "With labels: how many on one sheet, 1 to 24. 4 for flyers, 8 to 10 for name cards, 21 or 24 for small labels."},
                    "scan": {"type": "string", "description": "For pdf with text or labels, in place of a photo: a code for phones to scan (QR), and what it says: a whole address (https://...), or a Wi-Fi as WIFI:T:WPA;S:its name;P:its password;; . Only what the person gave you, never an address you made up."},
                    "calendar": {"type": "object", "properties": {"from": {"type": "string", "description": "The first month, like 2027-01."}, "months": {"type": "integer", "description": "How many, 12 when left out."},
                                                                  "days": {"type": "array", "items": {"type": "object", "properties": {"day": {"type": "string", "description": "2027-03-14; for what comes every year, a birthday, 03-14"}, "until": {"type": "string", "description": "The last day of something longer, like a vacation."}, "says": {"type": "string", "description": "A few words, like: Ana's birthday"}}, "required": ["day", "says"]}},
                                                                  "week": {"type": "string", "enum": ["monday", "sunday"], "description": "Only if they say how the week begins, else as on this computer."}, "language": {"type": "string", "description": "Theirs, like en or de."},
                                                                  "photos": {"type": "array", "items": {"type": "string"}, "description": "For a photo calendar: photos they gave you, by name, one over each month in this order; fewer begin again."}},
                                 "description": "For pdf, in place of text: every calendar to print or hang up, and never a table for it. The program counts the days. A sheet for each month with room to write, their special days in it; with one_page all months on one sheet. Public holidays only if they ask, and then only those you are sure of."},
                    "inside": {"type": "string", "description": "For pdf: makes a card to fold, for a birthday, a thank you or an invitation: these words stand inside, on the right. `text` is its front then (a few words, # for the big line, an emoji alone on a line for a picture), with `photo` over them. One sheet, printed on one side, folded twice."},
                    "inside_left": {"type": "string", "description": "With inside: words for the left side, like a poem. Mostly left out."},
                    "speed": {"type": "number", "description": "For sound: 1 is normal, 0.75 slow, 0.6 very slow, 1.3 fast."},
                    "subtitles": {"type": "array", "items": {"type": "string"}, "description": "For a film in `pages`: words under it while they are said, each like '0:12-0:16 Now Ben tries it', with the times ReadFile gives; put right what was misheard, or write it in their other language. ['as heard'] for a long one: all it says, as it is."},
                    "small": {"type": "boolean", "description": "With pages: small enough to mail (a photo about 1600 dots wide, a film under 17 MB)."},
                    "sheets": {"type": "array", "items": {"type": "object", "properties": {"name": {"type": "string"}, "rows": {"type": "array", "items": {"type": "array", "items": {"type": ["string", "number", "null"]}}}}},
                               "description": "For excel with more than one sheet: each with its name and rows, in place of rows."},
                },
                "required": ["kind", "name"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    @staticmethod
    def told(slide):
        """What a voice says while a slide is shown: its notes, else its words."""
        title, lines, rows, notes, _ = slide
        end = lambda w: w if re.search(r"[.!?:\u2026]\W*$", w) else w + "."
        return notes.strip() or "\n".join(end(re.sub(r"\*\*?", "", w).strip()) for w in [title] + [w for _, w, _ in lines] if w.strip())

    def shorter(self, kwargs, sorry):
        """A film of theirs in its own shape and with its own sound: only a part of it, or small enough for a mail, or both."""
        given = kwargs["pages"]
        try:
            given = json.loads(given) if isinstance(given, str) and given.strip().startswith("[") else given
        except ValueError:
            pass
        small, files, all_ = str(kwargs.get("small")).lower() == "true", handed(), []
        for g in given if isinstance(given, list) else [given]:
            g = g if isinstance(g, dict) else {"file": g}
            name, part = str(g.get("file") or "").strip(), str(g.get("pages") or "").strip()
            if name.lower() not in files:
                name, part = part_of(name)[0], name[len(part_of(name)[0]):].strip(" ,;") or part
            path = files.get(name.lower())
            if not path or not path.lower().endswith(MOVING):
                return sorry("I have no film '%s'. Hand me the name of a film they gave you; photos become a film with `text`." % name[:80])
            cut = part_of(name + " " + part.strip("()"))[1] if part else []
            if part and not cut:
                return sorry("Say the part like 0:12-0:20.")
            if small and not cut and not kwargs.get("subtitles") and os.path.getsize(path) <= MAILS:
                return sorry("%s is small enough for a mail as it is: %s. Nothing to make." % (name, megabytes(os.path.getsize(path))))
            all_.append((name, path, cut))
        if not program():
            return sorry("I can do that only on a Mac for now.")
        if not all_ or len(all_) > 8:
            return sorry("One to eight films at a time.")
        made, words = [], []
        if str(kwargs.get("subtitles") or "").strip() not in ("", "False", "false"):
            if len(all_) > 1:
                return sorry("Subtitles for one film at a time.")
            words = under(kwargs["subtitles"], lambda: beside("read_file_agent.py").words_in(all_[0][1])[0] or "")[:3000]
            if not words:
                return sorry("I hear no words in it to write under it. Hand me the lines yourself, like 0:12-0:16 and the words.")
        for name, path, cut in all_:
            to, f = place(str(kwargs.get("name") or "") if len(all_) == 1 and kwargs.get("name") else os.path.splitext(name)[0] + (" part" if cut else " with words" if words else " small"), "mp4")
            os.close(f)
            what, said = {"of a film": path, "budget": MAILS // len(all_) if small else 0}, {}
            what.update(zip(("from", "to"), cut), **({"words": words} if words else {}))
            try:
                said = json.loads(subprocess.run([program(), "--photo", to], input=json.dumps(what).encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=340 // len(all_)).stdout.decode("utf-8") or "{}")
            except subprocess.TimeoutExpired:
                said = {"error": "It is so long that it takes too much time in one go. Offer a part of it."}
            except (OSError, ValueError):
                pass
            if not said.get("seconds"):
                os.path.exists(to) and os.remove(to)
                return sorry("%s: %s%s" % (name, said.get("error") or "The film could not be made.", " It lasts %d:%02d." % divmod(int(said["it lasts"]), 60) if said.get("it lasts") else "") + (" Made before that: %s." % ", ".join(m["made"] for m in made) if made else ""))
            made.append({"made": os.path.basename(to), "seconds": said["seconds"], "of": said["it lasts"], "size": megabytes(os.path.getsize(to)), "was": megabytes(os.path.getsize(path)), "dots": "%d x %d" % (said["wide"], said["high"])})
        return json.dumps(dict({"status": "success", "note": "It stands under your answer. In its own shape, with its own sound; the film they gave is untouched."}, **(made[0] if len(made) == 1 else {"all of them": made}), **({"words under it": [w[2] for w in words][:12], "lines": len(words), "check": "Written by listening: names can be wrong. Say which you are not sure of."} if words else {})), ensure_ascii=False)

    def film(self, kwargs, plan, found, more, sorry):
        """The slides as a film; the Mac writes it (native/Film.swift)."""
        what = {"film": on_paper(plan, found), "color": str(kwargs.get("color") or "").lower()}
        try:
            what["seconds"] = min(900, max(0, float(kwargs.get("seconds") or 0)))
        except (TypeError, ValueError):
            pass
        if str(kwargs.get("music") or "").strip():
            name = str(kwargs["music"]).strip()
            at = handed().get(name)
            if not at or not at.lower().endswith(SOUNDS):
                return sorry("They gave you no music with that name. Ask them to drop the piece on the window, or make the film without.")
            what["music"] = at
        if not program():
            return sorry("I can make a film only on a Mac for now. Offer the photos as slides.")
        what["stands"] = str(kwargs.get("stands")).lower() == "true"
        own = 0   # what they spoke themselves: played from where it lies, and left there
        for s, slide in zip(plan, what["film"]):
            memo = OWN_VOICE.search(s[3])
            if memo:
                at = handed().get(memo.group(1).strip())
                if not at or not at.lower().endswith(SOUNDS):
                    return sorry("They gave you no recording named %s." % memo.group(1).strip())
                slide["voice"], own = at, own + 1
        voices = []
        if str(kwargs.get("read_aloud")).lower() == "true":
            whole = " ".join(self.told(s) for s in plan)
            for s, slide in zip(plan, what["film"]):
                words = self.told(s)
                if not words or "voice" in slide or "clip" in slide and not s[3]:   # a film of theirs has a sound of its own
                    continue
                v, f = place("Voice for a film", "m4a")
                os.close(f)
                voices.append((v, words, slide))

            def speak(v):
                r = subprocess.run([program(), "--sound", v[0]], input=v[1].encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=120)
                return {} if r.returncode == 0 else json.loads(r.stdout.decode("utf-8") or "{}")
            try:
                with concurrent.futures.ThreadPoolExecutor(4) as few:
                    bad = next((b for b in few.map(speak, voices) if b), None)
            except (OSError, ValueError, subprocess.TimeoutExpired):
                bad = {}
                voices, _ = [], [os.path.exists(v[0]) and os.remove(v[0]) for v in voices]
            if bad or not voices and not own:
                for v in voices:
                    os.path.exists(v[0]) and os.remove(v[0])
                return sorry((bad or {}).get("error") or ("The voice of this Mac did not answer." if whole.strip() else "There are no words on the slides to read. Write 'Notes: ' lines."))
            for v, _, slide in voices:
                slide["voice"] = v
        to, f = place(kwargs.get("name"), "mp4")
        os.close(f)
        said = {}
        try:
            r = subprocess.run([program(), "--photo", to], input=json.dumps(what).encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=300)
            said = json.loads(r.stdout.decode("utf-8") or "{}")
        except (OSError, ValueError, subprocess.TimeoutExpired):
            pass
        for v in voices:
            os.path.exists(v[0]) and os.remove(v[0])
        if not said.get("seconds") or not os.path.getsize(to):
            os.remove(to)
            if isinstance(said.get("photo"), int) and what["film"][said["photo"]].get("part"):
                return sorry("That part can't be cut out for slide %d: the film is shorter than that, or the end stands before the beginning. ReadFile tells how long it is and what is when." % (said["photo"] + 1))
            return sorry("One of the photos can't be opened: the one on slide %d." % (said["photo"] + 1) if isinstance(said.get("photo"), int) else said.get("error") or "The film could not be made.")
        more.update(said, **{"megabytes": round(os.path.getsize(to) / 1e6, 1), "sound": (("their own voice tells it on %d of the slides%s" % (own, ", a voice of this computer the rest" if voices else "") if own else "a voice of this computer tells it") + (", their music softly under it from the start to the very end (a short piece begins again)" if "music" in what else "")) if voices or own else "their music, from the start to the very end (a short piece begins again), softly out at the end" if "music" in what else "only what is in their own films" if any("clip" in s for s in what["film"]) else "none: it is silent"})
        if found:
            more["how the photos lie in it"] = ("wide photos whole, a soft copy of themselves above and below; standing ones fill it, cut at the sides" if what["stands"] else "standing photos whole, a soft copy of themselves left and right; wide ones fill it, cut at top and bottom") + " to its shape (a phone photo loses about a quarter), faces kept in"
        if os.path.basename(to) != wanted(kwargs.get("name"), "mp4"):
            more["named"] = wanted(kwargs.get("name"), "mp4")
        return json.dumps(dict({"status": "success", "made": os.path.basename(to), "note": "It stands under your answer. They open it with one press."}, **more), ensure_ascii=False)

    def cut(self, path, shape):
        """The bytes of a photo for a place of that shape (wide / high): on a Mac cut around the faces, elsewhere as it is."""
        to = None
        if program():
            to, f = place("For a slide", "jpg")
            os.close(f)
        try:
            if to and not subprocess.run([program(), "--photo", to], input=json.dumps({"photo": path, "shape": shape, "whole": True, "long": 1920}).encode("utf-8"), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60).returncode and os.path.getsize(to):
                path = to
            with open(path, "rb") as f:
                data = f.read(20_000_001)
        finally:
            if to:
                os.remove(to)
        if not all(dots(data) or (0,)) or len(data) > 20e6:
            raise ValueError("%s can't go on a slide. It takes a JPG or a PNG of up to 20 MB." % os.path.basename(path))
        return data

    def photos(self, kwargs, all_, sorry):
        """Each photo, and each page of a PDF, as a JPG, in its own size or small. More than eight come in one zip."""
        some = []
        for a in all_:
            if not a["path"].lower().endswith(".pdf"):
                some.append((a["path"], 0))
            elif not a["pages"]:
                return sorry("Say which pages of %s, like 1-3." % os.path.basename(a["path"]))
            else:
                some += [(a["path"], n) for n in a["pages"]]
        all_ = some
        if len(all_) > 300:
            return sorry("At most 300 at once.")
        made, was, now, data = [], 0, 0, []
        try:
            for path, page in all_:
                to, f = place((kwargs.get("name") if len(all_) == 1 else None) or os.path.splitext(os.path.basename(path))[0] + (" page %d" % page if page else ""), "jpg")
                os.close(f)
                made.append(to)
                if subprocess.run([program(), "--picture-in", path, to] + ([] if kwargs.get("small") else ["whole"]) + (["page=%d" % page] if page else []), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60).returncode or not os.path.getsize(to):
                    raise ValueError("%s has no page %d that I can open." % (os.path.basename(path), page) if page else "%s is no picture I can read." % os.path.basename(path))
                was, now = was + (0 if page else os.path.getsize(path)), now + os.path.getsize(to)
            if len(made) > 8:
                to, f = place(kwargs.get("name") or "Photos", "zip")
                with os.fdopen(f, "wb") as out, zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as z:
                    for p in made:
                        z.write(p, os.path.basename(p))
                for p in made:
                    os.remove(p)
                made = [to]
        except (OSError, ValueError, subprocess.TimeoutExpired) as e:
            for p in made:
                if os.path.isfile(p):
                    os.remove(p)
            return sorry(str(e) if isinstance(e, ValueError) else "I could not write them (%s)." % (getattr(e, "strerror", None) or type(e).__name__))
        names = [os.path.basename(p) for p in made]
        return json.dumps({"status": "success", "made": names if len(names) > 1 else names[0], "photos": len(all_), **({"size was": megabytes(was)} if was else {}), "size now": megabytes(now),
                           "note": "%s under your answer. The place, the time and the camera are not in the copies; their own photos stay as they were." % ("All in one zip, it stands" if len(all_) > 8 else "They stand")}, ensure_ascii=False)

    def joined(self, kwargs, sorry):
        """One PDF of photos and pages of others."""
        try:
            all_ = page_list(kwargs["pages"])
        except ValueError:
            all_ = "Hand me the pages as a list."
        if isinstance(all_, str):
            return sorry(all_)
        if not program():
            return sorry("I can do that only on a Mac for now.")
        if str(kwargs.get("kind")).lower() in ("jpg", "jpeg"):
            return self.photos(kwargs, all_, sorry)
        try:
            to, f = place(kwargs.get("name"), "pdf")
            os.close(f)
            p = subprocess.run([program(), "--paper", to], input=json.dumps({"title": os.path.basename(to)[:-4], "pages": all_, "small": bool(kwargs.get("small"))}).encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=240)
        except (OSError, subprocess.TimeoutExpired) as e:
            return sorry("I could not write the file (%s)." % (getattr(e, "strerror", None) or type(e).__name__))
        try:
            told = json.loads(p.stdout.decode("utf-8"))
        except ValueError:
            told = {}
        if p.returncode or not os.path.getsize(to):
            os.remove(to)
            at = told.get("at")
            return sorry("%s%s" % ("%s: " % os.path.basename(all_[at]["path"]) if isinstance(at, int) and at < len(all_) else "", told.get("error") or "I can make a PDF only on a Mac for now."))
        size = {}
        if kwargs.get("small"):
            was, now = sum(os.path.getsize(p) for p in {a["path"] for a in all_}), os.path.getsize(to)
            if not any(a["pages"] for a in all_) and now > was * 0.9:
                os.remove(to)
                return sorry("It can't get smaller: it has %s, and hardly any of that is pictures. %s" % (megabytes(was), "Send it in parts, by its pages." if was > 20e6 else "Most mail programs take that."))
            size = {"size was": megabytes(was), "size now": megabytes(now)}
        try:   # read as it stands now: a sentence that runs over two photos only makes sense in order
            reads = "" if len(all_) == 1 else subprocess.run([program(), "--words-in", to], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60).stdout.decode("utf-8", "replace").strip()
        except (OSError, subprocess.TimeoutExpired):
            reads = ""
        return json.dumps({"status": "success", "made": os.path.basename(to), "pages": told.get("pages"), **size, **({"reads now": reads if len(reads) <= 6000 else reads[:6000] + " [... I stopped reading here; the file goes on, all of it is there]"} if reads else {}), "note": ("Go by `reads now` for the order and for what it says. " if reads else "") + ("Its pictures are coarser now, its words the same. " if size else "") + "It stands under your answer. They open it with one press. The photos of sheets were cut out, set straight and can be searched; their own files stay as they were."}, ensure_ascii=False)

    def aloud(self, kwargs, sorry):
        """A text, or files they gave, read into a sound file by this computer. The words of a file go to nobody."""
        if not program():
            return sorry("I can do that only on a Mac for now.")
        text, names = str(kwargs.get("text") or ""), []
        if kwargs.get("pages"):
            try:
                given = json.loads(kwargs["pages"]) if isinstance(kwargs["pages"], str) and kwargs["pages"].strip().startswith("[") else kwargs["pages"]
            except ValueError:
                return sorry("Hand me the files as a list.")
            files, reader, text = handed(), beside("read_file_agent.py"), ""
            for g in given if isinstance(given, list) else [given]:
                g = g if isinstance(g, dict) else {"file": str(g)}
                name = str(g.get("file") or "").strip()
                path = files.get(name.lower())
                if not path or not reader:
                    return sorry("I have no file '%s'. There are: %s." % (name[:80], "; ".join(os.path.basename(p) for p in files.values())[:600] or "none"))
                if path.lower().endswith(reader.HEARD):
                    return sorry("%s is a sound already." % os.path.basename(path))
                words, why = reader.words_in(path)
                if words is None or not words.strip():
                    return sorry("%s: %s" % (os.path.basename(path), why or "There are no words in it."))
                want = which_pages(g.get("pages"))
                if want is None:
                    return sorry("Say pages like 1-3, 5.")
                if want and re.search(r"(?m)^\[page \d+\]$", words):
                    parts = re.split(r"(?m)^\[page (\d+)\]$\n?", words)
                    by = dict(zip(map(int, parts[1::2]), parts[2::2]))
                    if not all(n in by for n in want):
                        return sorry("%s has %d pages." % (os.path.basename(path), len(by)))
                    words = "\n".join(by[n] for n in want)
                text += words.strip() + "\n\n"
                names.append(os.path.basename(path))
        if not text.strip():
            return sorry("Hand me the words, or a file they gave you.")
        if len(text) > LISTEN:
            return sorry("That is about %d hours of listening, too much for one file. Offer it in parts, by its pages (about %d letters are three hours; it has %d)." % (round(len(text) / 60000), LISTEN, len(text)))
        try:
            to, f = place(kwargs.get("name") or os.path.splitext(names[0] if names else "To listen to")[0], "m4a")
            os.close(f)
            p = subprocess.run([program(), "--sound", to, str(kwargs.get("speed") or 1)], input=text.encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=330)
        except subprocess.TimeoutExpired:
            os.remove(to)
            return sorry("It took too long. Offer it in parts.")
        except OSError as e:
            return sorry("I could not write the file (%s)." % (e.strerror or type(e).__name__))
        try:
            told = json.loads(p.stdout.decode("utf-8"))
        except ValueError:
            told = {}
        if p.returncode or not os.path.getsize(to):
            os.remove(to)
            return sorry(told.get("error") or "I can do that only on a Mac for now.")
        s = int(told.get("seconds") or 0)
        return json.dumps({"status": "success", "made": os.path.basename(to), "long": "%d:%02d minutes" % divmod(s, 60) if s < 3600 else "%d:%02d hours" % divmod(s // 60, 60), "size": megabytes(os.path.getsize(to)),
                           "language": told.get("language"), "voice": told.get("voice"), "note": "It stands under your answer, one press plays it. AirDrop or a mail to themselves brings it to the phone. You have not heard it."}, ensure_ascii=False)

    def perform(self, **kwargs):
        out, later = self.make(**{k: v for k, v in kwargs.items() if k != "for_later"}), kwargs.get("for_later")
        if later is not True and str(later).lower() != "true":
            return out
        try:
            said = json.loads(out)
            made = said.get("made") if said.get("status") == "success" else None
            if made and program():
                r = subprocess.run([program(), "--for-later", json.dumps(made if isinstance(made, list) else [made])], stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
                told = json.loads(r.stdout.decode("utf-8", "replace") or "{}")
                if told.get("waits"):
                    said["note"] = (str(said.get("note") or "") + " " + told["note"]).strip()
                    return json.dumps(said, ensure_ascii=False)
        except (ValueError, OSError, subprocess.TimeoutExpired):
            pass
        return out

    def make(self, **kwargs):
        sorry = lambda words: json.dumps({"status": "error", "message": words})
        if str(kwargs.get("kind")).lower() in ("sound", "audio", "m4a", "mp3"):
            return self.aloud(kwargs, sorry)
        if kwargs.get("pages") and str(kwargs.get("kind")).lower() in ("film", "video", "movie", "mp4"):
            return self.shorter(kwargs, sorry)
        if kwargs.get("pages"):
            return self.joined(kwargs, sorry)
        kind = str(kwargs.get("kind") or ("excel" if kwargs.get("rows") or kwargs.get("sheets") else "word")).lower()
        ending = {"word": "docx", "docx": "docx", "excel": "xlsx", "xlsx": "xlsx", "pdf": "pdf", "text": "txt", "txt": "txt", "powerpoint": "pptx", "pptx": "pptx", "slides": "pptx", "film": "mp4", "video": "mp4", "movie": "mp4", "mp4": "mp4"}.get(kind)
        # A text by the ending they asked for: notes.md, list.csv.
        if (ending == "txt" or kind in ("markdown", "md", "csv", "tsv")) and not kwargs.get("pages"):
            asked = os.path.splitext(str(kwargs.get("name") or ""))[1].lower().lstrip(".")
            ending = asked if asked in ("md", "csv", "tsv") else {"markdown": "md"}.get(kind, kind) if kind in ("markdown", "md", "csv", "tsv") else "txt"
        if not ending:
            return sorry("I can make a Word file, an Excel file, a PowerPoint file, a PDF or a text file.")
        more = {}
        if ending == "xlsx":
            try:
                given = kwargs.get("sheets")
                given = json.loads(given) if isinstance(given, str) else given
                sheets = [(str(s.get("name") or ""), read_rows(s.get("rows"))) for s in given if isinstance(s, dict)] if isinstance(given, list) and given else [("", read_rows(kwargs.get("rows")))]
            except ValueError:
                return sorry("Hand me the rows as a list of lists.")
            sheets = [(n, r) for n, r in sheets if r][:20]
            if not sheets:
                return sorry("Hand me the rows, the first with the names of the columns.")
            if sum(len(str(c)) for _, r in sheets for l in r for c in l) > MOST or max(len(l) for _, r in sheets for l in r) > 200:
                return sorry("That is too much for one file.")
            used, named = set(), []
            for n, (name, rows) in enumerate(sheets, 1):   # Excel takes 31 letters, none of these signs, and no name twice
                name = " ".join(re.sub(r"[\[\]:*?/\\']", " ", name).split())[:28] or "Sheet %d" % n
                while name.lower() in used:
                    name = "%s %d" % (name[:26], n)
                used.add(name.lower())
                named.append((name, rows))
            data = xlsx(named)
            book = {}
            book.update((n.lower(), Sums(r, book)) for n, r in named)
            out, bad, typed = {}, [], set()
            for n, _ in named:
                a, b, c = told(book[n.lower()], n + "!" if len(named) > 1 else "")
                out.update(a), bad.extend(b), typed.update(c)
            if out:
                more["the formulas show"] = dict(list(out.items())[:60])
            if bad:
                more["stand there as words, no formula"] = bad[:12]
            if typed:
                more["typed into many formulas"] = {"numbers": sorted(typed)[:12], "so": "Changing one of these in the table changes nothing else. If they may want to change it, make the table again with it once in a cell of its own ($H$1) that the formulas point at; else never say that the table follows."}
            more["rows"] = [len(r) - 1 for _, r in named] if len(named) > 1 else len(named[0][1]) - 1
        else:
            text, rows = str(kwargs.get("text") or ""), []
            try:
                rows = read_rows(kwargs.get("rows")) if ending == "pdf" and kwargs.get("rows") else []
            except ValueError:
                return sorry("Hand me the rows as a list of lists.")
            photo, logo = None, bool(kwargs.get("logo")) and not kwargs.get("photo")
            if kwargs.get("logo") and kwargs.get("photo"):
                return sorry("A logo or a photo, not both on one sheet yet. Ask which.")
            if ending in ("pdf", "docx") and (kwargs.get("photo") or logo):
                given = page_list([str(kwargs.get("photo") or kwargs["logo"])])
                if isinstance(given, str):
                    return sorry(given)
                photo = given[0]["path"]
                if photo.lower().endswith(".pdf"):
                    return sorry("The photo has to be a picture. For a page of a PDF make it a JPG first (kind jpg).")
            scan = str(kwargs.get("scan") or "").strip() if ending == "pdf" else ""
            wifi = re.fullmatch(r"(?is)(WIFI:.*?S:.*?;P:)(.*?)(;;?)", scan)
            if wifi and ";H:" not in wifi.group(2).upper():   # a password with ; in it ends there for a phone, unless it is marked
                scan = wifi.group(1) + re.sub(r'(?<!\\)([;,":])', r"\\\1", wifi.group(2)) + ";;"
            if scan and photo:
                return sorry("A photo or a code to scan, not both on one sheet. Ask which, or make two.")
            if len(scan.encode("utf-8")) > 1200:
                return sorry("That is too long for a code to scan. An address works best.")
            labels, sheet = kwargs.get("labels") if ending == "pdf" else None, 0
            if labels:
                try:
                    labels = json.loads(labels) if isinstance(labels, str) and labels.strip().startswith("[") else labels
                except ValueError:
                    pass
                labels = [str(l) for l in (labels if isinstance(labels, list) else [labels]) if str(l).strip()][:600]
                if sum(map(len, labels)) > MOST:
                    return sorry("That is too much for one file.")
                try:
                    sheet = min(24, max(0, int(kwargs.get("on_a_sheet") or 0)))
                except (TypeError, ValueError):
                    sheet = 0
            days = None
            if kwargs.get("calendar"):
                if ending != "pdf":
                    return sorry("A calendar is made as a PDF. Take kind pdf.")
                try:
                    days, told_ = months(kwargs["calendar"])
                except (ValueError, AttributeError, TypeError) as e:
                    return sorry(str(e) if type(e) is ValueError else "I can't read that calendar. Hand me from, months and days.")
                if days["months"] > 12 and str(kwargs.get("one_page")).lower() == "true":
                    return sorry("At most 12 months fit on one sheet. Make a file for each year.")
                more.update(told_)
                pics = kwargs["calendar"].get("photos") if isinstance(kwargs["calendar"], dict) else json.loads(kwargs["calendar"]).get("photos")
                if pics:
                    if str(kwargs.get("one_page")).lower() == "true":
                        return sorry("Photos stand over the months when each has a sheet of its own. Leave out one_page.")
                    given = page_list([str(p) for p in (pics if isinstance(pics, list) else [pics])][:24])
                    if isinstance(given, str):
                        return sorry(given)
                    if any(g["path"].lower().endswith(".pdf") for g in given):
                        return sorry("Only photos can stand over the months, no PDF.")
                    days["photos"] = [g["path"] for g in given]
            slides_ = ending == "pdf" and (str(kwargs.get("as_slides")).lower() == "true" or bool(re.search(r"(?im)^\s*!?\[photo:.+\]\s*$", text)))
            card = {"front": text, "inside": str(kwargs.get("inside") or ""), "left": str(kwargs.get("inside_left") or "")} if ending == "pdf" and str(kwargs.get("inside") or "").strip() else None
            if card and (labels or scan or rows):
                return sorry("A card to fold has a front and words inside, nothing else. Make the other as a file of its own.")
            if card:   # "- Miro" under a line is who says it, not a list
                card = {k: re.sub(r"(?m)^\s*[-\u2013\u2014]\s+", "\u2013\u00a0", w) for k, w in card.items()}
            if card and sum(map(len, card.values())) > 3000:
                return sorry("That is too much for a card. Keep it short.")
            if card:
                more["how to fold"] = "Print it on one side, at full size. Fold the top half to the back, then the left half to the back: the front is in front, the words are inside."
            if not text.strip() and not rows and not labels and not card and not days:
                return sorry("Hand me the words that shall stand in it.")
            if len(text) + sum(len(str(c)) for r in rows for c in r) > MOST:
                return sorry("That is too much for one file.")
            try:
                letters = min(36, max(8, round(float(kwargs.get("letters") or 11))))
            except (TypeError, ValueError):
                letters = 11
            image = None
            if photo and ending == "docx":
                with open(photo, "rb") as f:
                    image = f.read(20_000_001)
                if not all(dots(image) or (0,)) or len(image) > 20e6:
                    return sorry("Word takes a JPG or a PNG of up to 20 MB there. Make it a JPG first (kind jpg, small), then use that one.")
            data = docx(text, letters, image, logo, str(kwargs.get("color") or "").lower()) if ending == "docx" else text.encode("utf-8") if ending in ("txt", "md", "csv", "tsv") else b""
            if ending in ("pptx", "mp4") or slides_:
                names = [n for s in slide_plan(text) for n in s[4:] if n]
                found = {}
                for n in names[:80]:
                    clip = handed().get(n.lower()) or handed().get(part_of(n)[0].lower())
                    if clip and clip.lower().endswith(MOVING):
                        if ending != "mp4":
                            return sorry("%s is a film, and only a film can hold it (kind film). Leave it out here, or offer them that." % n)
                        found[n] = clip
                        continue
                    given = page_list([n])
                    if isinstance(given, str) or given[0]["path"].lower().endswith(".pdf"):
                        return sorry(given if isinstance(given, str) else "On a slide goes a photo. %s is a PDF: make it a JPG first (kind jpg)." % n)
                    found[n] = given[0]["path"]
                if len(names) > 80:
                    return sorry("At most 80 photos in one file.")
                if names:
                    more["photos in it"] = len(names)
            if ending == "mp4":
                return self.film(kwargs, slide_plan(text), found, more, sorry)
            if ending == "pptx":
                try:
                    data, more["slides"] = pptx(text, str(kwargs.get("color") or "").lower(), lambda n, shape: self.cut(found[n], shape))
                except ValueError as e:
                    return sorry(str(e))
        try:
            to, f = place(kwargs.get("name"), ending)
            with os.fdopen(f, "wb") as out:
                out.write(data)
            if ending == "pdf":
                p = program() and subprocess.run([program(), "--paper", to], input=json.dumps({"title": os.path.basename(to)[:-4], "slides": on_paper(slide_plan(text), found), "color": str(kwargs.get("color") or "").lower()} if slides_ else days and {"title": os.path.basename(to)[:-4], "calendar": days, "one page": str(kwargs.get("one_page")).lower() == "true", "color": kwargs.get("color") if kwargs.get("color") in ("green", "blue", "orange", "rose", "violet") else "blue"} or paper(text, rows, os.path.basename(to)[:-4], letters, str(kwargs.get("one_page")).lower() == "true", str(kwargs.get("sign")).lower() == "true", photo, labels, sheet, scan, card, logo, str(kwargs.get("color") or "").lower() or None)).encode("utf-8"), capture_output=True, timeout=60)
                drawn = p and p.returncode == 0
                try:
                    more.update(json.loads(p.stdout.decode("utf-8")) if drawn else {})   # how many pages it takes, and how big the letters are
                except ValueError:
                    pass
                if drawn and not days and not slides_ and 1 < more.get("pages", 1) <= 12:   # what stands where, so that nobody says "the answers are on page 2" when they are not
                    seen = subprocess.run([program(), "--words-in", to], stdin=subprocess.DEVNULL, capture_output=True, timeout=60).stdout.decode("utf-8", "replace")
                    sheets_ = re.split(r"(?m)^\[page (\d+)\]\n", seen)
                    more["each page"] = {n: "%s ... %s" % (w.strip().split("\n")[0][:60], w.strip().split("\n")[-1][:60]) for n, w in zip(sheets_[1::2], sheets_[2::2]) if w.strip()}
                if drawn and scan and more.get("pages", 9) <= 6:   # read again as a phone would: no sign goes out with a dead code
                    seen = subprocess.run([program(), "--words-in", to], stdin=subprocess.DEVNULL, capture_output=True, timeout=60).stdout.decode("utf-8", "replace")
                    more["the code"] = "I read it again on the finished sheet, and it works. It says: " + seen.split("[a code to scan stands on it, and says: ", 1)[1].split("]\n")[0].strip().rstrip("]")[:300] if "[a code to scan stands on it, and says: " in seen else "I could NOT read it on the finished sheet: say so, and offer fewer on a sheet."
                if not drawn or not os.path.getsize(to):
                    os.remove(to)
                    return sorry("I could not make that code." if p and p.returncode == 1 and scan else "That photo can't be opened." if p and (p.returncode == 1 and photo or p.returncode == 2 and slides_) else "I can make a PDF only on a Mac for now. Offer a Word file.")
        except (OSError, subprocess.TimeoutExpired) as e:
            return sorry("I could not write the file (%s)." % (getattr(e, "strerror", None) or type(e).__name__))
        if os.path.basename(to) != wanted(kwargs.get("name"), ending):   # that name was taken: made again in one answer, only this one is shown (files_made in src/mind.rs)
            more["named"] = wanted(kwargs.get("name"), ending)
        return json.dumps(dict({"status": "success", "made": os.path.basename(to), "note": "It stands under your answer. They open it with one press."}, **more), ensure_ascii=False)
