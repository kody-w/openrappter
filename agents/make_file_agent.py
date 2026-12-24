"""MakeFile: a letter as a Word file or a PDF, a table as an Excel file, words as a text file.

The file stands under the answer, to open with one press. It lies in OpenRappter's own folder and is sent nowhere; no file
of the person's is ever changed or replaced. Word and Excel files are written here by hand (they are small zips of XML),
so nothing has to be installed.
"""
import datetime
import io
import json
import os
import re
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
            z.writestr(zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0)), words.encode("utf-8"), zipfile.ZIP_DEFLATED)
    return out.getvalue()


def package(main, kind, more=(), inner=()):
    """The parts every such file has: what is in it, and which part comes first."""
    types = "".join('<Override PartName="/%s" ContentType="application/vnd.openxmlformats-officedocument.%s+xml"/>' % t for t in [(main, kind)] + [(n, k) for n, k, _ in more])
    folder, name = main.split("/")
    links = "".join('<Relationship Id="%s" Type="%s/%s" Target="%s"/>' % (i, REL, what, to) for i, what, to in inner)
    return [("[Content_Types].xml", HEAD + '<Types xmlns="%s/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
             '<Default Extension="xml" ContentType="application/xml"/>%s</Types>' % (PKG, types)),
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


def word_table(rows):
    many = max(len(r) for r in rows)
    edge = "".join('<w:%s w:val="single" w:sz="4" w:space="0" w:color="BBBBBB"/>' % s for s in ("top", "left", "bottom", "right", "insideH", "insideV"))
    out = '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>%s</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>%s</w:tblGrid>' % (
        edge, '<w:gridCol w:w="%d"/>' % (9000 // many) * many)
    for n, row in enumerate(rows):
        out += "<w:tr>" + "".join('<w:tc><w:tcPr><w:tcW w:w="%d" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr>%s</w:p></w:tc>' % (9000 // many, runs(c, n == 0))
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
        elif re.fullmatch(r"\s*(-{3,}|\*{3,}|_{3,})\s*", line):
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
        elif kind == "item":
            body.append(para(runs(what), '<w:numPr><w:ilvl w:val="%d"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="40"/>' % n))
        elif kind == "rule":
            body.append(para("", '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="BBBBBB"/></w:pBdr>'))
        else:
            body.append(para(runs(what)))
    return body, starts


def docx(text):
    body, starts = word(text)
    lists = len(starts)
    size = lambda n, before: '<w:style w:type="paragraph" w:styleId="Heading%d"><w:name w:val="heading %d"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="%d" w:after="80"/><w:outlineLvl w:val="%d"/></w:pPr><w:rPr><w:b/><w:sz w:val="%d"/></w:rPr></w:style>' % (n, n, before, n - 1, {1: 34, 2: 28, 3: 24}[n])
    styles = HEAD + ('<w:styles xmlns:w="%s"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>'
                     '<w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>%s</w:styles>'
                     % (W, "".join(size(n, b) for n, b in ((1, 240), (2, 200), (3, 160)))))
    level = lambda n, kind, mark, start=1: '<w:lvl w:ilvl="%d"><w:start w:val="%d"/><w:numFmt w:val="%s"/><w:lvlText w:val="%s"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="%d" w:hanging="360"/></w:pPr></w:lvl>' % (n, start, kind, mark, 720 * (n + 1) - 360 * n)
    kinds = ['<w:abstractNum w:abstractNumId="0">%s%s</w:abstractNum>' % (level(0, "bullet", "\u2022"), level(1, "bullet", "\u2013"))]
    kinds += ['<w:abstractNum w:abstractNumId="%d">%s</w:abstractNum>' % (n + 1, level(0, "decimal", "%1.", starts[n])) for n in range(lists)]
    numbers = HEAD + '<w:numbering xmlns:w="%s">%s%s</w:numbering>' % (W, "".join(kinds), "".join('<w:num w:numId="%d"><w:abstractNumId w:val="%d"/></w:num>' % (n + 1, n) for n in range(lists + 1)))
    page = '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>'
    kind = "wordprocessingml.%s"
    return packed(package("word/document.xml", kind % "document.main", [("word/styles.xml", kind % "styles", styles), ("word/numbering.xml", kind % "numbering", numbers)],
                          [("rId1", "styles", "styles.xml"), ("rId2", "numbering", "numbering.xml")])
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


class Sums:
    """Counts the formulas of one sheet, so that a preview and a phone show the sum too. It knows + - * / and brackets, and
    SUM, AVERAGE, MIN, MAX and COUNT; anything else is no formula here and stands there as words."""

    def __init__(self, rows):
        self.rows, self.known = rows, {}

    def at(self, name):
        letters, n = re.fullmatch(r"\$?([A-Z]{1,2})\$?(\d{1,6})", name).groups()
        x = 0
        for c in letters:
            x = x * 26 + ord(c) - 64
        return int(n) - 1, x - 1

    def value(self, y, x):
        v = self.rows[y][x] if 0 <= y < len(self.rows) and x < len(self.rows[y]) else None
        if isinstance(v, str) and v.strip().startswith("="):
            if (y, x) not in self.known:
                self.known[y, x] = None   # one that needs itself has no value
                self.known[y, x] = self.count(v)
            if self.known[y, x] is None:
                raise ValueError
            return self.known[y, x]
        return None if v is None else number(v)

    def count(self, formula):
        try:
            left = re.findall(r"\s*(?:(SUM|AVERAGE|MIN|MAX|COUNT)(?=\()|(\$?[A-Z]{1,2}\$?\d{1,6})(?![\w(])|(\d+(?:\.\d+)?)|(\S))", formula.strip()[1:].upper())
            out = self.sum(left, 0)
            return out[0] if out[1] == len(left) else None
        except (ValueError, IndexError, ZeroDivisionError, RecursionError, OverflowError):
            return None

    def sum(self, t, i):
        a, i = self.product(t, i)
        while i < len(t) and t[i][3] and t[i][3] in "+-":
            b, k = self.product(t, i + 1)
            a, i = (a + b if t[i][3] == "+" else a - b), k
        return a, i

    def product(self, t, i):
        a, i = self.one(t, i)
        while i < len(t) and t[i][3] and t[i][3] in "*/":
            b, k = self.one(t, i + 1)
            a, i = (a * b if t[i][3] == "*" else a / b), k
        return a, i

    def one(self, t, i):
        do, ref, num, sign = t[i]
        if num:
            return float(num), i + 1
        if ref:
            return self.value(*self.at(ref)) or 0, i + 1
        if sign == "-":
            a, i = self.one(t, i + 1)
            return -a, i
        if sign == "(":
            a, i = self.sum(t, i + 1)
            if t[i][3] != ")":
                raise ValueError
            return a, i + 1
        if not do:
            raise ValueError
        i, all_ = i + 2, []
        while True:
            if t[i][1] and t[i + 1][3] == ":":
                (y1, x1), (y2, x2) = self.at(t[i][1]), self.at(t[i + 2][1])
                all_ += [self.value(y, x) for y in range(min(y1, y2), min(max(y1, y2) + 1, len(self.rows))) for x in range(min(x1, x2), max(x1, x2) + 1)]
                i += 3
            else:
                a, i = self.sum(t, i)
                all_.append(a)
            if t[i][3] == ")":
                break
            if t[i][3] != ",":
                raise ValueError
            i += 1
        all_ = [a for a in all_ if a is not None]
        return {"SUM": sum, "COUNT": len, "MIN": lambda l: min(l or [0]), "MAX": lambda l: max(l or [0]), "AVERAGE": lambda l: sum(l) / len(l)}[do](all_), i + 1


def cell(at, v, head, sums, y, x, sign, codes):
    """A number is a number, a day a day, and a sum (=SUM(B2:B9)) counts. Everything else is words. In a column of amounts
    each number shows the sign of the money; in a column with codes like 02139 every one stays as it was written."""
    if v is None or v == "":
        return ""
    if isinstance(v, bool):
        v = "yes" if v else "no"
    words = lambda w: '<c r="%s" t="inlineStr" %s><is><t xml:space="preserve">%s</t></is></c>' % (at, 's="1"' if head else "", clean(w.replace("**", "")))
    if head:
        return words(str(v))
    look = ' s="%d"' % sign if sign else ""
    if isinstance(v, str) and v.strip().startswith("="):
        try:
            got = sums.value(y, x)
        except ValueError:
            return words(v)
        return '<c r="%s"%s><f>%s</f><v>%s</v></c>' % (at, "" if "COUNT(" in v.upper() else look, clean(v.strip()[1:].upper()), repr(round(got, 10)))
    if codes:
        return words(str(v))
    n = number(v)
    if n is not None:
        return '<c r="%s"%s><v>%s</v></c>' % (at, look, repr(n) if n != int(n) else int(n))
    v = str(v)
    try:
        if re.fullmatch(r"\d{4}-\d\d-\d\d", v.strip()):
            return '<c r="%s" s="3"><v>%d</v></c>' % (at, (datetime.date(*map(int, v.strip().split("-"))) - datetime.date(1899, 12, 30)).days)
    except ValueError:
        pass
    return words(v)


def looks(rows):
    """For the columns of a sheet: what counts its sums, which sign of money each shows, and which hold codes."""
    sums = Sums(rows)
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
    for n, (name, rows) in enumerate(sheets, 1):
        wide = [min(60, max([8] + [len(str(r[c])) + 2 for r in rows if c < len(r) and r[c] is not None])) for c in range(max(len(r) for r in rows))]
        sums, signs, codes = looks(rows)
        data = "".join('<row r="%d">%s</row>' % (y, "".join(cell(column(x) + str(y), v, y == 1, sums, y - 1, x, signs[x], codes[x]) for x, v in enumerate(r))) for y, r in enumerate(rows, 1))
        parts.append(("xl/worksheets/sheet%d.xml" % n, kind % "worksheet", HEAD + '<worksheet xmlns="%s"><sheetViews><sheetView workbookViewId="0"%s><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>%s</cols><sheetData>%s</sheetData></worksheet>'
                      % (X, ' tabSelected="1"' if n == 1 else "", "".join('<col min="%d" max="%d" width="%d" customWidth="1"/>' % (c, c, w) for c, w in enumerate(wide, 1)), data)))
        names.append('<sheet name="%s" sheetId="%d" r:id="rId%d"/>' % (clean(name), n, n))
        inner.append(("rId%d" % n, "worksheet", "worksheets/sheet%d.xml" % n))
    shown = lambda s: clean('"%s"#,##0.00;-"%s"#,##0.00' % (s, s))
    look = lambda num, font: '<xf numFmtId="%d" fontId="%d" fillId="0" borderId="0" xfId="0"%s%s/>' % (num, font, ' applyNumberFormat="1"' if num else "", ' applyFont="1"' if font else "")
    styles = HEAD + ('<styleSheet xmlns="%s"><numFmts count="4"><numFmt numFmtId="164" formatCode="%s"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="166" formatCode="%s"/><numFmt numFmtId="167" formatCode="%s"/></numFmts>'
                     '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
                     '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6">%s</cellXfs></styleSheet>'
                     % (X, shown("$"), shown("\u20ac"), shown("\u00a3"), "".join(look(*l) for l in ((0, 0), (0, 1), (164, 0), (165, 0), (166, 0), (167, 0)))))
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
                    n = round(sums.value(y, x), 10)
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


def paper(text, rows, title):
    """What native/Paper.swift draws."""
    out, counted = [], 0
    for kind, n, what in blocks(text) if text.strip() else []:
        if kind == "table":
            right = [all(number(r[c].replace("**", "")) is not None for r in what[1:] if c < len(r) and r[c]) and len(what) > 1 for c in range(max(len(r) for r in what))]
            out.append({"k": "table", "rows": [[{"runs": pieces(c), "right": right[x]} for x, c in enumerate(r)] for r in what]})
        elif kind in ("number", "first number"):
            counted = n if kind == "first number" else counted + 1
            out.append({"k": "item", "n": 0, "mark": "%d." % counted, "runs": pieces(what)})
        else:
            out.append({"k": kind, "n": n, "runs": pieces(what)})
    if rows:
        out.append({"k": "table", "rows": [[{"runs": [(w, False, False)] if w else [], "right": r} for w, r in line] for line in shown(rows)]})
    return {"title": title, "blocks": out}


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


def place(name, ending):
    """A new file beside no other of its name, where everything lies that is made for the person to look at (src/forms.rs)."""
    folder = os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.expanduser("~/.openrappter"), "given", "filled")
    os.makedirs(folder, mode=0o700, exist_ok=True)
    stem = "".join(c if c.isalnum() or c in " ._-" else " " for c in re.sub(r"(?i)\.(docx?|xlsx?|pdf|csv|txt|md)$", "", str(name or "").strip()))
    stem = " ".join(stem.split()).strip(". ")[:80].strip(". ") or "My file"
    if stem.split(".")[0].upper() in {"CON", "PRN", "AUX", "NUL"} | {k + str(n) for k in ("COM", "LPT") for n in range(1, 10)}:
        stem = "My " + stem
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
                "Make a file for the person when they want one: a letter or a text as a Word file, a table or a list of amounts as an Excel file, either as a PDF to hand on, plain text. "
                "It stands under your answer and opens with one press, so give no path, and don't repeat all of it in your answer. "
                "To change one, make it again whole; the older one stays. It does not fill in a form they gave you (FillForm does), nor change a file of theirs."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "kind": {"type": "string", "enum": ["word", "excel", "pdf", "text"]},
                    "name": {"type": "string", "description": "What it is called, like 'Letter to the landlord'."},
                    "text": {"type": "string", "description": "For word, pdf and text: all of it, as it shall stand there. In Word and PDF # makes a heading, - and 1. a list, **bold**, and | a | b | a table."},
                    "rows": {"type": "array", "items": {"type": "array", "items": {"type": ["string", "number", "null"]}},
                             "description": "For excel, and for a table in a pdf (under the text, if there is any): the rows, the first with the names of the columns. Amounts as numbers or like $12.50, days like 2027-05-15. A sum as =SUM(B2:B9), so that it goes on counting."},
                    "sheets": {"type": "array", "items": {"type": "object", "properties": {"name": {"type": "string"}, "rows": {"type": "array", "items": {"type": "array", "items": {"type": ["string", "number", "null"]}}}}},
                               "description": "For excel with more than one sheet: each with its name and rows, in place of rows."},
                },
                "required": ["kind", "name"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        sorry = lambda words: json.dumps({"status": "error", "message": words})
        kind = str(kwargs.get("kind") or ("excel" if kwargs.get("rows") or kwargs.get("sheets") else "word")).lower()
        ending = {"word": "docx", "docx": "docx", "excel": "xlsx", "xlsx": "xlsx", "pdf": "pdf", "text": "txt", "txt": "txt"}.get(kind)
        if not ending:
            return sorry("I can make a Word file, an Excel file, a PDF or a text file.")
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
            more["rows"] = [len(r) - 1 for _, r in named] if len(named) > 1 else len(named[0][1]) - 1
        else:
            text, rows = str(kwargs.get("text") or ""), []
            try:
                rows = read_rows(kwargs.get("rows")) if ending == "pdf" and kwargs.get("rows") else []
            except ValueError:
                return sorry("Hand me the rows as a list of lists.")
            if not text.strip() and not rows:
                return sorry("Hand me the words that shall stand in it.")
            if len(text) + sum(len(str(c)) for r in rows for c in r) > MOST:
                return sorry("That is too much for one file.")
            data = docx(text) if ending == "docx" else text.encode("utf-8") if ending == "txt" else b""
        try:
            to, f = place(kwargs.get("name"), ending)
            with os.fdopen(f, "wb") as out:
                out.write(data)
            if ending == "pdf":
                drawn = program() and subprocess.run([program(), "--paper", to], input=json.dumps(paper(text, rows, os.path.basename(to)[:-4])).encode("utf-8"), capture_output=True, timeout=60).returncode == 0
                if not drawn or not os.path.getsize(to):
                    os.remove(to)
                    return sorry("I can make a PDF only on a Mac for now. Offer a Word file.")
        except (OSError, subprocess.TimeoutExpired) as e:
            return sorry("I could not write the file (%s)." % (getattr(e, "strerror", None) or type(e).__name__))
        return json.dumps(dict({"status": "success", "made": os.path.basename(to), "note": "It stands under your answer. They open it with one press."}, **more), ensure_ascii=False)
