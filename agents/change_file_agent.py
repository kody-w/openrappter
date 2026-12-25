"""ChangeFile: a Word, Excel or text file of the person's, changed as they asked, as a copy.

Only what was asked for changes: letters keep their look, columns their width, formulas go on counting, and everything this file
knows nothing about goes along byte for byte. The first file is never written to. A new row or column moves what stands behind it,
and the sums, charts and marks that end there take it in. Standard library only.
"""
import csv
import datetime
import html
import importlib.util
import io
import json
import os
import posixpath
import re
import subprocess
import tempfile
import unicodedata
import zipfile
from xml.dom import minidom

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/change_file_agent",
    "version": "1.0.0",
    "display_name": "Change File",
    "description": "Changes a Word, Excel or text file of yours, as a copy.",
    "author": "OpenRappter",
    "tags": ["files"],
    "category": "productivity",
}

MOST = 60 * 1024 * 1024       # the largest file, unfolded
PART = 12 * 1024 * 1024       # the largest piece of one that is changed
TEXTS = (".txt", ".md", ".csv", ".tsv")
MAY = {"SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "ROUND", "ABS", "IF", "AND", "OR", "NOT", "SUMIF", "SUMIFS", "COUNTIF", "COUNTIFS", "AVERAGEIF"}


class Sorry(Exception):
    pass


# --- which file, and where the copy goes ---

def _json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def folder():
    return os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.expanduser("~/.openrappter"), "given", "filled")


def plain(name):
    """A name as the ear hears it: small letters, one kind of apostrophe, and one way to write an umlaut (a Mac knows two)."""
    return re.sub("[\u2018\u2019`]", "'", unicodedata.normalize("NFC", str(name))).lower()


class Names(dict):
    """Files by name; one asked for with another apostrophe or umlaut is found too."""

    def get(self, name, other=None):
        return self[name] if name in self else next((p for n, p in self.items() if plain(n) == plain(name)), other)


def let_me(p, *names):
    """The window asks the person with one button whether this may be read (src/let_read.rs). None: nobody can be asked."""
    if not p or not all(names):
        return None
    try:
        r = subprocess.run([p, "--let-read", json.dumps(names)], capture_output=True, timeout=30, stdin=subprocess.DEVNULL)
        v = json.loads(r.stdout.decode("utf-8", "replace") or "{}")
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return None
    return json.dumps({"status": "waiting", "asked for": list(names), "note": v["note"]}, ensure_ascii=False) if v.get("asked") else None


def files_here():
    """The files the person handed to this raptr, newest first and named as ReadFile names them, and those made for them."""
    at = os.getcwd()
    card = _json(os.path.join(at, "raptr.json")) or {}
    who = str(card.get("by") or "") if card.get("play") else os.path.basename(at)
    out, seen, names = Names(), set(), {}
    for g in reversed(_json(os.path.join(os.path.dirname(os.path.dirname(at)), "given.json")) or []):
        path = str(g.get("path") or "") if isinstance(g, dict) and g.get("to") == who else ""
        if not path or path in seen or not os.path.isfile(path):
            continue
        seen.add(path)
        name = os.path.basename(path)
        names[name] = names.get(name, 0) + 1
        out.setdefault((name if names[name] == 1 else "%s (%d)" % (name, names[name])).lower(), path)
    made = folder()
    for n in os.listdir(made) if os.path.isdir(made) else []:
        out.setdefault(n.lower(), os.path.join(made, n))
    return out


def place(path):
    os.makedirs(folder(), mode=0o700, exist_ok=True)
    stem, ending = os.path.splitext(os.path.basename(path))
    stem = re.sub(r" changed( \d+)?$", "", stem)[:80].strip(". ") + " changed"
    n = 1
    while True:
        to = os.path.join(folder(), stem + (" %d" % n if n > 1 else "") + ending.lower())
        try:
            return to, os.open(to, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
        except FileExistsError:
            n += 1


# --- a packed file: the parts that are changed are read, all others go along as they are ---

class Packed:
    def __init__(self, path):
        self.z = zipfile.ZipFile(path)
        if sum(i.file_size for i in self.z.infolist()) > MOST:
            raise Sorry("That file is too big for me to change.")
        self.names, self.open, self.gone, self.born = self.z.namelist(), {}, set(), []

    def xml(self, name):
        if name not in self.open:
            if self.z.getinfo(name).file_size > PART:
                raise Sorry("That file is too big for me to change.")
            data = self.z.read(name)
            if b"<!DOCTYPE" in data[:2000] or b"<!ENTITY" in data:
                raise Sorry("That is not a plain document.")
            self.open[name] = minidom.parseString(data)
        return self.open[name]

    def raw(self, name):
        return self.open[name].toxml(encoding="UTF-8") if name in self.born else self.z.read(name)

    def bear(self, name, doc, kind=None):
        """A part that was not there before."""
        self.names.append(name)
        self.born.append(name)
        self.open[name] = doc
        if kind:
            all_ = self.xml("[Content_Types].xml").documentElement
            e = new(all_, "Override")
            e.setAttribute("PartName", "/" + name)
            e.setAttribute("ContentType", kind)
            all_.appendChild(e)

    def tidy_up(self):
        """What nothing leads to any more goes too: the pictures and notes of a slide that was taken out."""
        reached, todo = set(), [p for _, p in self.links("").values()]
        while todo:
            n = todo.pop()
            if n in self.names and n not in reached:
                reached.add(n)
                todo += [p for _, p in self.links(n).values()]
        for n in [n for n in self.names if not n.endswith(("/", ".rels")) and n != "[Content_Types].xml" and n not in reached and n not in self.gone]:
            self.drop(n)
        for n in [n for n in self.names if n.endswith(".rels") and n != "_rels/.rels"]:
            if posixpath.join(posixpath.dirname(posixpath.dirname(n)), posixpath.basename(n)[:-5]) in self.gone:
                self.gone.add(n)

    def links(self, name):
        """Where a part's links lead: {id: (kind, part)}"""
        at = posixpath.join(posixpath.dirname(name), "_rels", posixpath.basename(name) + ".rels")
        if at not in self.names:
            return {}
        return {r.getAttribute("Id"): (r.getAttribute("Type").rsplit("/", 1)[-1], posixpath.normpath(posixpath.join(posixpath.dirname(name), r.getAttribute("Target"))) if not r.getAttribute("Target").startswith("/") else r.getAttribute("Target")[1:])
                for r in under(self.xml(at), "Relationship") if r.getAttribute("TargetMode") != "External"}

    def drop(self, name):
        """A part that no longer fits: its entry in the list of kinds and the link to it go too."""
        if name not in self.names:
            return
        self.gone.add(name)
        for e in under(self.xml("[Content_Types].xml"), "Override"):
            if e.getAttribute("PartName") == "/" + name:
                e.parentNode.removeChild(e)
        for rel in [n for n in self.names if n.endswith(".rels")]:
            if posixpath.basename(name) in self.raw(rel).decode("utf-8", "replace"):
                for r in under(self.xml(rel), "Relationship"):
                    if posixpath.basename(r.getAttribute("Target")) == posixpath.basename(name):
                        r.parentNode.removeChild(r)

    def whole(self):
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as to:
            for i in self.z.infolist():
                if i.filename in self.gone:
                    continue
                to.writestr(i, self.open[i.filename].toxml(encoding="UTF-8") if i.filename in self.open else self.z.read(i.filename), compress_type=i.compress_type)
            for n in self.born:
                if n not in self.gone:
                    to.writestr(n, self.raw(n))
        return out.getvalue()


def under(node, *tags):
    out, todo = [], list(reversed(node.childNodes))
    while todo:
        e = todo.pop()
        if e.nodeType == e.ELEMENT_NODE:
            if e.localName in tags:
                out.append(e)
            todo.extend(reversed(e.childNodes))
    return out


def kids(node, *tags):
    return [e for e in node.childNodes if e.nodeType == e.ELEMENT_NODE and (not tags or e.localName in tags)]


def over(node, tag):
    node = node.parentNode
    while node is not None and getattr(node, "localName", None) != tag:
        node = node.parentNode
    return node


def new(beside, tag, words=None):
    e = beside.ownerDocument.createElementNS(beside.namespaceURI, (beside.prefix + ":" if beside.prefix else "") + tag)
    if words is not None:
        write(e, words)
    return e


def write(e, words):
    while e.firstChild:
        e.removeChild(e.firstChild)
    e.appendChild(e.ownerDocument.createTextNode(re.sub("[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", words)))
    if e.localName == "t" and words != words.strip():
        e.setAttribute("xml:space", "preserve")


def words_of(e):
    return "".join(c.data for c in e.childNodes if c.nodeType in (c.TEXT_NODE, c.CDATA_SECTION_NODE))


# --- words ---

SAME = [("'\u2018\u2019\u02bc", "['\u2018\u2019\u02bc]"), ("\"\u201c\u201d\u201e", "[\"\u201c\u201d\u201e]"), ("-\u2010\u2011\u2013\u2014", "[-\u2010\u2011\u2013\u2014]")]


def whole(text, find):
    """Where the words stand as whole words, in any case (to black them out)."""
    return [(m.start(), m.end()) for m in re.finditer(WHOLE(find), text, re.I)]


def WHOLE(find):
    return r"(?<![^\W_])" + r"\s+".join(map(re.escape, find.split())) + r"(?![^\W_])"


def spots(text, find):
    """Where the words stand; when not letter for letter, then with any spaces, quotes and dashes."""
    out = [(m.start(), m.end()) for m in re.finditer(re.escape(find), text)]
    if out or not find.strip():
        return out
    like = lambda c: next((k for s, k in SAME if c in s), re.escape(c))
    return [(m.start(), m.end()) for m in re.finditer(r"\s+".join("".join(map(like, w)) for w in find.split()), text)]


def differ(old, to):
    """Only what differs is touched, so that the look of the rest stays: (from, till, new words)"""
    a = 0
    while a < min(len(old), len(to)) and old[a] == to[a]:
        a += 1
    b = 0
    while b < min(len(old), len(to)) - a and old[-1 - b] == to[-1 - b]:
        b += 1
    return a, len(old) - b, to[a:len(to) - b]


def tidy(s):
    return " ".join(str(s).replace("|", " ").split()).lower()


def one_of(all_, said, what):
    """The one that says this, whole or in part. all_: [(words, thing)]"""
    want = tidy(said)
    if not want:
        raise Sorry("Say which %s, by its words." % what)
    hits = [t for w, t in all_ if tidy(w) == want] or [t for w, t in all_ if want in tidy(w)]
    if not hits:
        raise Sorry("No %s says '%s'. Read the file and take the words as they stand there." % (what, str(said)[:100]))
    if len(hits) > 1:
        raise Sorry("'%s' stands in %d places. Take more words of the right one." % (str(said)[:100], len(hits)))
    return hits[0]


class Line:
    """A paragraph's words over all the pieces they are written in. A tab or a break counts as one letter nobody may touch."""

    def __init__(self, p, para="p"):
        self.p, self.at, self.text = p, [], ""
        for e in under(p, "t", "tab", "br", "cr", "rPh"):
            if (over(e, para) if e.localName != "rPh" else None) is not p or over(e, "tabs") or over(e, "tabLst") or over(e, "rPh"):
                continue
            s = words_of(e) if e.localName == "t" else "\t" if e.localName == "tab" else "\n"
            self.at += [(e if e.localName == "t" else None, i) for i in range(len(s))]
            self.text += s

    def put(self, a, b, to):
        i, j, words = differ(self.text[a:b], to)
        a, b = a + i, a + j
        if "\n" in words:
            raise Sorry("New lines go in with 'after' and 'add'.")
        if any(t is None for t, _ in self.at[a:b]):
            raise Sorry("There is a tab or a line break within '%s'. Hand me the words before or after it." % self.text[a:b][:80])
        if a == b:
            near = [x for x in (self.at[a - 1] if a else None, self.at[a] if a < len(self.at) else None) if x and x[0]]
            if not near:
                raise Sorry("I found no place for '%s'." % words[:80])
            t, k = near[0]
            k += 1 if a and near[0] is self.at[a - 1] else 0
            write(t, words_of(t)[:k] + words + words_of(t)[k:])
        else:
            first, by = self.at[a][0], {}
            for t, k in self.at[a:b]:
                by.setdefault(id(t), (t, []))[1].append(k)
            for t, ks in by.values():
                s = words_of(t)
                write(t, s[:ks[0]] + (words if t is first else "") + s[ks[-1] + 1:])
        self.__init__(self.p, self.p.localName)


def swap(lines, c, told):
    """find -> replace over the lines."""
    find, to = str(c["find"]), str(c.get("replace") or "")
    found = [(l, (whole if c.get("black") else spots)(l.text, find)) for l in lines]
    many = sum(len(s) for l, s in found if not over(l.p, "Fallback"))
    if not many:
        if c.get("black"):   # inside a longer one that is black already, or in a part that `clean` takes out
            return
        raise Sorry("'%s' does not stand in the file. Read it and take the words as they stand there; one line at a time." % find[:100])
    if many > 1 and not c.get("everywhere"):
        raise Sorry("'%s' stands there %d times. Take more words around the right one, or say everywhere." % (find[:100], many))
    for l, s in found:
        for a, b in reversed(s):
            l.put(a, b, to)
    told.append("'%s' -> '%s'%s" % (find[:100], to[:100], " (%d times)" % many if many > 1 else ""))


# --- Word ---

HEADING = re.compile(r"(?i)head|title|berschrift|titre|t[i\u00ed]tulo|titolo|rubrik|kop\d")


class Word:
    def __init__(self, z):
        self.z = z
        self.parts = [n for n in z.names if re.fullmatch(r"word/(document|header\d*|footer\d*|footnotes|endnotes)\.xml", n)]
        if "word/document.xml" not in self.parts:
            raise Sorry("That is no Word file I can read.")
        self.main = z.xml("word/document.xml")

    def lines(self):
        return [Line(p) for n in self.parts for p in under(self.z.xml(n), "p")]

    def body(self):
        """Where lines and rows may come and go."""
        return [self.main]

    def places(self):
        return [(l.text, l.p) for m in self.body() for l in map(Line, under(m, "p")) if not over(l.p, "Fallback")]

    def rows(self):
        return [("  |  ".join(" ".join(" ".join(Line(p).text for p in under(c, "p")).split()) for c in kids(r, "tc")), r) for m in self.body() for r in under(m, "tr")]

    def in_cell(self, tc):
        return kids(tc, "p")

    def fill(self, p, words):
        """The paragraph says this now, in the look its first words have."""
        look = next((r for r in under(p, "rPr") if r.parentNode.localName == "r" and under(r.parentNode, "t")), None) or next((r for r in under(p, "rPr") if r.parentNode.localName == "pPr"), None)
        run = new(p, "r")
        if look is not None:
            look = look.cloneNode(True)
            run.appendChild(look)
        for i, bit in enumerate(words.replace("**", "").split("\t")):
            if i:
                run.appendChild(new(p, "tab"))
            run.appendChild(new(p, "t", bit))
        for e in kids(p):
            if e.localName != "pPr":
                p.removeChild(e)
        if words:
            p.appendChild(run)

    def fresh(self, e):
        """A copy without the marks that may stand there only once."""
        e = e.cloneNode(True)
        for x in [e] + under(e, "p", "tr"):
            for k in [k for k in x.attributes.keys() if k.endswith((":paraId", ":textId"))]:
                x.removeAttribute(k)
        for x in under(e, "bookmarkStart", "bookmarkEnd", "commentRangeStart", "commentRangeEnd", "commentReference", "sectPr", "footnoteReference"):
            x.parentNode.removeChild(x)
        return e

    def add(self, c, told):
        said, add = str(c["after"]), c["add"]
        if isinstance(add, list):
            for cells in add if add and all(isinstance(r, list) for r in add) else [add]:
                first = one_of(self.rows(), said, "row of a table")
                row = getattr(first, "after_it", None) or first
                like = row
                if row is kids(row.parentNode, "tr")[0] and len(kids(row.parentNode, "tr")) > 1:   # not in the look of the head
                    like = kids(row.parentNode, "tr")[1]
                fresh = self.fresh(like)
                there = kids(fresh, "tc")
                if len(cells) > len(there):
                    raise Sorry("That table has %d columns." % len(there))
                for i, tc in enumerate(there):
                    ps = self.in_cell(tc)
                    for p in ps[1:]:
                        p.parentNode.removeChild(p)
                    self.fill(ps[0], "" if i >= len(cells) or cells[i] is None else str(cells[i]))
                row.parentNode.insertBefore(fresh, row.nextSibling)
                first.after_it = fresh
                told.append("new row: " + " | ".join("" if x is None else str(x) for x in cells)[:200])
            return
        p = first = one_of(self.places(), said, "line")
        p = getattr(p, "after_it", None) or p
        like = p
        style = next((s.getAttribute(s.prefix + ":val") for s in under(p, "pStyle")), "")
        if HEADING.search(style):
            n = p.nextSibling
            while n is not None and not (n.nodeType == n.ELEMENT_NODE and n.localName == "p" and Line(n).text.strip()):
                n = n.nextSibling
            like = n or p
        for words in str(add).replace("\r\n", "\n").split("\n"):
            fresh = self.fresh(like)
            self.fill(fresh, words)
            p.parentNode.insertBefore(fresh, p.nextSibling)
            p = fresh
            if words.strip():
                told.append("new line: " + words[:200])
        first.after_it = p

    def row(self, c, told):
        """A whole row of a table, a | b, so that the right one of two like cells is changed."""
        cells = kids(one_of(self.rows(), c["find"], "row of a table"), "tc")
        to = [w.strip() for w in str(c.get("replace") or "").strip().strip("|").split("|")]
        if len(to) != len(cells):
            raise Sorry("That row has %d cells. Hand me as many, with | between them." % len(cells))
        for tc, words in zip(cells, to):
            lines = [Line(p) for p in under(tc, "p")]
            if tidy(" ".join(l.text for l in lines)) == tidy(words) and " ".join(" ".join(l.text for l in lines).split()) == words:
                continue
            full = [l for l in lines if l.text.strip()]
            if len(full) == 1:
                full[0].put(0, len(full[0].text), words)
            elif not full:
                self.fill(lines[0].p, words)
            else:
                raise Sorry("The cell '%s' has several lines. Change one of them by its words." % " ".join(l.text for l in full)[:80])
        told.append("'%s' -> '%s'" % (str(c["find"])[:100], str(c.get("replace"))[:100]))

    def remove(self, c, told):
        said = str(c["remove"])
        if "|" in said:
            row = one_of(self.rows(), said, "row of a table")
            if len(kids(row.parentNode, "tr")) < 2:
                raise Sorry("That is the only row of its table.")
            row.parentNode.removeChild(row)
        else:
            p = one_of(self.places(), said, "line")
            if under(p, "drawing", "pict", "object"):
                raise Sorry("There is a picture in that line. Take out its words with find and replace.")
            if under(p, "sectPr") or p.parentNode.localName in ("tc", "txBody") and len(kids(p.parentNode, "p")) < 2:
                self.fill(p, "")
            else:
                p.parentNode.removeChild(p)
        told.append("taken out: " + said[:200])

    def work(self, changes):
        told = []
        for c in changes:
            if "find" in c and "|" in str(c["find"]) and self.rows():
                self.row(c, told)
            elif "find" in c:
                swap(self.lines(), c, told)
            elif "after" in c and "add" in c:
                self.add(c, told)
            elif "remove" in c:
                self.remove(c, told)
            else:
                raise Sorry("In a Word file a change is find and replace, after and add, or remove.")
        return told, {}


# --- PowerPoint ---

SLIDE = re.compile(r"(?i)^\W*slide\s+(\d+)\W*$")


class PowerPoint(Word):
    """Words, lines and table rows as in Word, on one slide or all; and whole slides, which come, go and move."""

    def __init__(self, z):
        self.z = z
        top = next((p for k, p in z.links("").values() if k == "officeDocument"), "")
        if top not in z.names or not under(z.xml(top), "sldIdLst"):
            raise Sorry("There are no slides in that file that I can read.")
        self.top, self.show, links = top, z.xml(top), z.links(top)
        self.list = under(self.show, "sldIdLst")[0]
        self.slides = [(links[self.rel(e)][1], e) for e in kids(self.list, "sldId") if self.rel(e) in links]   # in the order they are shown, as ReadFile counts them
        self.only, self.out = None, set()
        self.fields = [(f, Line(f, "fld").text) for n, _ in self.slides for f in under(z.xml(n), "fld")]

    @staticmethod
    def rel(e, name="id"):
        return next((a.value for a in e.attributes.values() if a.prefix and a.localName == name), "")

    def number(self, said):
        m = SLIDE.match(str(said)) or re.fullmatch(r"\s*(\d+)\s*", str(said))
        n = int(m.group(1)) if m else 0
        if not 1 <= n <= len(self.slides):
            raise Sorry("There is no slide %s. There are %d." % (str(said).strip()[:40], len(self.slides)))
        if n in self.out:
            raise Sorry("Slide %d is taken out already." % n)
        return n

    def body(self):
        parts = [n for i, (n, _) in enumerate(self.slides, 1) if i not in self.out and self.only in (None, i)]
        return [self.z.xml(p) for n in parts for p in [n] + [p for k, p in self.z.links(n).values() if k == "notesSlide" and p in self.z.names]]   # with what the speaker says

    def lines(self):
        return [Line(p) for m in self.body() for p in under(m, "p")]

    def in_cell(self, tc):
        return under(tc, "p")

    def fill(self, p, words):
        look = next((r for r in under(p, "rPr") if under(r.parentNode, "t")), None)
        end = next(iter(kids(p, "endParaRPr")), None)
        run = new(p, "r")
        if look is not None or end is not None:
            fresh = new(p, "rPr")
            for a in (look if look is not None else end).attributes.values():
                if a.localName not in ("err", "dirty"):
                    fresh.setAttribute(a.name, a.value)
            for e in kids(look if look is not None else end):
                if e.localName not in ("hlinkClick", "hlinkMouseOver", "extLst"):
                    fresh.appendChild(e.cloneNode(True))
            run.appendChild(fresh)
        run.appendChild(new(p, "t", words.replace("**", "")))
        for e in kids(p):
            if e.localName not in ("pPr", "endParaRPr"):
                p.removeChild(e)
        if words:
            p.insertBefore(run, end)

    def fresh(self, e):
        if e.localName == "tr" and any(c.getAttribute("rowSpan") not in ("", "1") or c.getAttribute("vMerge") in ("1", "true") for c in kids(e, "tc")):
            raise Sorry("There are joined cells in that row, so I cannot take it as a pattern.")
        e = e.cloneNode(True)
        for x in kids(e, "extLst"):   # its own number
            e.removeChild(x)
        return e

    @staticmethod
    def shape(slide, *kinds):
        """The first box for this: ("title", "ctrTitle"), or ("", "obj", "body") for the text."""
        for s in under(slide, "sp"):
            ph = under(s, "ph")
            if ph and (ph[0].getAttribute("type") or "") in kinds and kids(s, "txBody"):
                return s
        return None

    def add(self, c, told):
        after = SLIDE.match(str(c["after"]))
        if after:
            return self.new_slide(0 if int(after.group(1)) == 0 else self.number(c["after"]), c["add"], told)
        if isinstance(c["add"], list):
            tr = one_of(self.rows(), str(c["after"]), "row of a table")
            super().add(c, told)
            frame, k = over(tr, "graphicFrame"), len(c["add"]) if c["add"] and all(isinstance(r, list) for r in c["add"]) else 1
            for ext in [e for x in kids(frame, "xfrm") for e in kids(x, "ext")] if frame is not None else []:
                if ext.getAttribute("cy").isdigit() and tr.getAttribute("h").isdigit():
                    ext.setAttribute("cy", str(int(ext.getAttribute("cy")) + k * int(tr.getAttribute("h"))))
            return
        p = one_of(self.places(), str(c["after"]), "line")
        box = over(p, "sp")
        if box is None or box is not self.shape(over(p, "sld") or box.ownerDocument, "title", "ctrTitle"):
            return super().add(c, told)
        text = self.shape(box.ownerDocument, "", "obj", "body", "subTitle")   # under a title is where its text begins
        if text is None:
            raise Sorry("That slide has only a title. Add a slide with the lines instead.")
        first = under(text, "p")[0]
        for words in str(c["add"]).replace("\r\n", "\n").split("\n"):
            line = self.fresh(first)
            self.fill(line, words)
            first.parentNode.insertBefore(line, first)
            told.append("new line: " + words[:200])

    def remove(self, c, told):
        said = str(c["remove"])
        if not SLIDE.match(said):
            tr = one_of(self.rows(), said, "row of a table") if "|" in said else None
            if tr is not None:
                self.fresh(tr)   # it says so when cells are joined
            return super().remove(c, told)
        n = self.number(said)
        if len(self.slides) - len(self.out) < 2:
            raise Sorry("That is the only slide.")
        part, entry = self.slides[n - 1]
        for other, _ in self.slides:   # links that jump to it
            ids = [i for i, (k, p) in self.z.links(other).items() if p == part] if other != part else []
            for e in under(self.z.xml(other), "hlinkClick", "hlinkMouseOver") if ids else []:
                if self.rel(e) in ids:
                    e.parentNode.removeChild(e)
        for e in self.entries(entry) + [e for l in under(self.show, "custShow") for e in under(l, "sld") if self.rel(e) == self.rel(entry)]:
            e.parentNode.removeChild(e)
        self.out.add(n)
        self.z.drop(part)
        for extra in ("docProps/app.xml", "docProps/thumbnail.jpeg"):   # they hold its title, or a picture of it
            self.z.drop(extra)
        told.append("slide %d taken out" % n)

    def entries(self, entry):
        """A slide's place in the order, and in its section."""
        return [entry] + [e for l in under(self.show, "sectionLst") for e in under(l, "sldId") if e.getAttribute("id") == entry.getAttribute("id")]

    def put_after(self, entry, n):
        """Entry comes after slide n, 0 for the front; in the section of the one it stands beside."""
        beside = self.slides[n - 1][1] if n else next(e for e in kids(self.list, "sldId") if e is not entry)
        beside = getattr(beside, "last_new", beside) if n else beside   # several new ones keep the order they were said in
        moved_ = self.entries(entry)
        for e in moved_[1:]:
            e.parentNode.removeChild(e)
        beside.parentNode.insertBefore(entry, beside.nextSibling if n else beside)
        for e in self.entries(beside)[1:2]:
            other = moved_[1] if len(moved_) > 1 else new(e, "sldId")
            other.setAttribute("id", entry.getAttribute("id"))
            e.parentNode.insertBefore(other, e.nextSibling if n else e)
        if n:
            self.slides[n - 1][1].last_new = entry

    def move(self, c, told):
        n, to = self.number(c["move"]), SLIDE.match(str(c.get("after")))
        if not to:
            raise Sorry("Say after which slide it goes (\"slide 2\"), or \"slide 0\" for the front.")
        to = 0 if int(to.group(1)) == 0 else self.number(c["after"])
        if to != n:
            self.put_after(self.slides[n - 1][1], to)
            told.append("slide %d now stands %s" % (n, "after slide %d" % to if to else "first"))

    def new_slide(self, n, add, told):
        words = [str(w) for w in add if w is not None] if isinstance(add, list) else str(add).replace("\r\n", "\n").split("\n")
        words = [re.sub(r"^\s*[-*\u2022]\s+", "", w).strip() for w in words if w.strip()]
        if not words:
            raise Sorry("Say what stands on the new slide: its title first, then its lines.")
        near = sorted((i for i in range(1, len(self.slides) + 1) if i not in self.out), key=lambda i: abs(i - n))
        like = next((self.slides[i - 1][0] for i in near if self.shape(self.z.xml(self.slides[i - 1][0]), "title") is not None and self.shape(self.z.xml(self.slides[i - 1][0]), "", "obj", "body") is not None), None)
        if like is None:
            raise Sorry("No slide here has a title with text under it, so I have no look for a new one.")
        doc = minidom.parseString(self.z.xml(like).toxml(encoding="UTF-8"))
        title, text = self.shape(doc, "title"), self.shape(doc, "", "obj", "body")
        tree = title.parentNode if title.parentNode is text.parentNode else None
        if tree is None:
            raise Sorry("The slides here are built in a way I cannot copy.")
        for e in kids(tree):
            foot = [p.getAttribute("type") for p in under(e, "ph")][:1]
            if e not in (title, text) and e.localName not in ("nvGrpSpPr", "grpSpPr") and foot not in (["sldNum"], ["ftr"], ["dt"]):
                tree.removeChild(e)
        for e in under(doc, "timing", "creationId", "extLst"):
            e.parentNode is not None and e.parentNode.removeChild(e)
        for e in under(text, "normAutofit"):
            for a in list(e.attributes.keys()):
                e.removeAttribute(a)
        for box, lines in ((title, words[:1]), (text, words[1:] or [""])):
            ps = under(box, "p")
            first = next((p for p in ps if Line(p).text.strip()), ps[0])
            for w in lines:
                line = self.fresh(first)
                self.fill(line, w)
                ps[0].parentNode.insertBefore(line, ps[0])
            for p in ps:
                p.parentNode.removeChild(p)
        doc.documentElement.removeAttribute("show") if doc.documentElement.hasAttribute("show") else None
        at = posixpath.dirname(like)
        k = 1 + max([int(m.group(1)) for m in (re.fullmatch(re.escape(at) + r"/slide(\d+)\.xml", x) for x in self.z.names) if m] or [0])
        part, rels = "%s/slide%d.xml" % (at, k), posixpath.join(at, "_rels", posixpath.basename(like) + ".rels")
        used = {a.value for e in under(doc, *{x.localName for x in doc.getElementsByTagName("*")}) for a in e.attributes.values() if a.prefix and "relationships" in (a.namespaceURI or "")}
        links = minidom.parseString(self.z.xml(rels).toxml(encoding="UTF-8"))
        for r in under(links, "Relationship"):
            if r.getAttribute("Type").rsplit("/", 1)[-1] != "slideLayout" and r.getAttribute("Id") not in used:
                r.parentNode.removeChild(r)
        self.z.bear(part, doc, "application/vnd.openxmlformats-officedocument.presentationml.slide+xml")
        self.z.bear("%s/_rels/slide%d.xml.rels" % (at, k), links)
        all_ = self.z.xml(posixpath.join(posixpath.dirname(self.top), "_rels", posixpath.basename(self.top) + ".rels")).documentElement
        ids = {r.getAttribute("Id") for r in kids(all_)}
        rid = next("rId%d" % i for i in range(1, 100000) if "rId%d" % i not in ids)
        r = new(all_, "Relationship")
        same = next(x for x in kids(all_) if x.getAttribute("Type").endswith("/slide"))
        for a, v in (("Id", rid), ("Type", same.getAttribute("Type")), ("Target", posixpath.relpath(part, posixpath.dirname(self.top)))):
            r.setAttribute(a, v)
        all_.appendChild(r)
        entry = kids(self.list, "sldId")[0].cloneNode(False)
        entry.setAttribute("id", str(1 + max([255] + [int(e.getAttribute("id")) for e in under(self.show, "sldId") if e.getAttribute("id").isdigit()])))
        entry.setAttribute(next(a.name for a in entry.attributes.values() if a.prefix and a.localName == "id"), rid)
        self.put_after(entry, n)
        told.append("new slide %s: %s" % ("after slide %d" % n if n else "at the front", " / ".join(words))[:300])

    def work(self, changes):
        told = []
        for c in changes:
            self.only = self.number(c["slide"]) if c.get("slide") not in (None, "") else None
            if "move" in c:
                self.move(c, told)
            elif any(k in c for k in ("find", "remove")) or "after" in c and "add" in c:
                told += super().work([c])[0]
            else:
                raise Sorry("In a PowerPoint file a change is find and replace, after and add, remove, or move and after.")
        for f, was in self.fields:   # a day that sets itself would come back
            if f.parentNode is not None and Line(f, "fld").text != was:
                run = new(f, "r")
                for e in kids(f, "rPr", "t"):
                    run.appendChild(e)
                f.parentNode.replaceChild(run, f)
        if self.out:
            self.z.tidy_up()
        return told, {}


# --- Excel: places ---

def letters(n):
    out = ""
    while n:
        n, r = divmod(n - 1, 26)
        out = chr(65 + r) + out
    return out


def count(name):
    n = 0
    for c in name:
        n = n * 26 + ord(c) - 64
    return n


CELL = r"\$?[A-Z]{1,3}\$?[1-9]\d{0,6}"
REF = re.compile(r"""("(?:[^"]|"")*")|((?:'(?:[^']|'')+'|[\w.]+)!)?(?<![\w.$])(%s(?::%s)?|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}|\$?[1-9]\d{0,6}:\$?[1-9]\d{0,6})(?![\w(.!\[])""" % (CELL, CELL))


class Spot:
    """One end of a reference: a cell, a whole column or a whole row."""

    def __init__(self, s):
        m = re.fullmatch(r"(\$?)([A-Z]{0,3})(\$?)(\d*)", s)
        self.fix = [m.group(3) or ("" if m.group(2) else m.group(1)), m.group(1) if m.group(2) else ""]
        self.n = [int(m.group(4)) if m.group(4) else None, count(m.group(2)) if m.group(2) else None]   # row, column

    def __str__(self):
        return (self.fix[1] + letters(self.n[1]) if self.n[1] else "") + (self.fix[0] + str(self.n[0]) if self.n[0] else "")


def moved(ref, axis, at, k, first=False):
    """A reference after k rows (axis 0) or columns (1) came in at `at`, or after the one at `at` went (k = -1). A range that ends
    right before a new one takes it in; `first`: one that begins there too, when only the heads stand above."""
    ends = [Spot(s) for s in ref.split(":")]
    a, b = ends[0].n[axis], ends[-1].n[axis]
    if a is None:
        return ref
    if k > 0:
        long_ = b > a
        a2, b2 = a + k if a >= at and not (first and long_ and a == at) else a, b + k if b >= at or long_ and b == at - 1 else b
    else:
        if a == b == at:
            return None
        a2, b2 = a - 1 if a > at else a, b - 1 if b >= at else b
    ends[0].n[axis], ends[-1].n[axis] = a2, b2
    return ":".join(map(str, ends))


def bare(sheet):
    sheet = sheet[:-1]
    return sheet[1:-1].replace("''", "'") if sheet.startswith("'") else sheet


def refs(formula, here):
    return [(bare(m.group(2)) if m.group(2) else here, m.group(3)) for m in REF.finditer(formula) if m.group(3)]


def shifted(formula, here, sheet, axis, at, k, first=False):
    def one(m):
        if not m.group(3) or (bare(m.group(2)) if m.group(2) else here) != sheet:
            return m.group()
        to = moved(m.group(3), axis, at, k, first)
        if to is None:
            raise Sorry("Something counts with what you want to take out (%s). Set its cells to nothing instead." % formula[:80])
        return (m.group(2) or "") + to
    return REF.sub(one, formula)


def carried(formula, rows, cols):
    """The formula as it reads when copied that far."""
    def one(m):
        if not m.group(3):
            return m.group()
        ends = [Spot(s) for s in m.group(3).split(":")]
        for e in ends:
            for i, by in ((0, rows), (1, cols)):
                if e.n[i] is not None and not e.fix[i]:
                    e.n[i] += by
                    if e.n[i] < 1:
                        raise Sorry("I cannot carry on the formula %s." % formula[:80])
        return (m.group(2) or "") + ":".join(map(str, ends))
    return REF.sub(one, formula)


def dates(z, styles):
    """The looks that show a day."""
    if styles not in z.names:
        return set()
    root = z.xml(styles)
    own = {f.getAttribute("numFmtId"): f.getAttribute("formatCode") for f in under(root, "numFmt")}
    out = set()
    for all_ in under(root, "cellXfs"):
        for i, x in enumerate(kids(all_, "xf")):
            k = x.getAttribute("numFmtId") or "0"
            code = re.sub(r'"[^"]*"|\[[^\]]*\]|\\.', "", own.get(k, "")).lower()
            if k.isdigit() and int(k) in list(range(14, 18)) + [22] or re.search("[dy]", code) and not re.search("[0#]", code):
                out.add(str(i))
    return out


def counter():
    """MakeFile's own way to count, from the file beside this one. Without it Excel counts when the file is opened."""
    try:
        at = os.path.join(os.path.dirname(os.path.abspath(__file__)), "make_file_agent.py")
        spec = importlib.util.spec_from_file_location("openrappter_counting", at)
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        return m
    except Exception:
        return None


# --- Excel: the file ---

class Excel:
    def __init__(self, z):
        self.z = z
        links = z.links("_rels/.rels") or {}
        self.book = "xl/workbook.xml"
        if self.book not in z.names:
            raise Sorry("That is no Excel file I can read.")
        links = z.links(self.book)
        self.sheets, self.parts = {}, {}
        for s in under(z.xml(self.book), "sheet"):
            kind, part = links.get(next((v for k, v in s.attributes.items() if k.endswith(":id")), ""), ("", ""))
            if kind == "worksheet" and part in z.names:
                self.sheets[s.getAttribute("name")] = part
        if not self.sheets:
            raise Sorry("There is no table in that file.")
        self.shared = next((p for k, p in links.values() if k == "sharedStrings"), None)
        self.styles = next((p for k, p in links.values() if k == "styles"), "xl/styles.xml")
        self.days, self.moves, self.behind, self.dirty = dates(z, self.styles), [], {}, set()
        early = any(p.getAttribute("date1904") in ("1", "true") for p in under(z.xml(self.book), "workbookPr"))
        self.zero = datetime.date(1904, 1, 1) if early else datetime.date(1899, 12, 30)
        self.open = []   # what only Excel can count

    def grid(self, sheet):
        """{row: (its element, {column: cell})}, read once; every place written out and every formula on its own."""
        if sheet in self.parts:
            return self.parts[sheet]
        root = self.z.xml(self.sheets[sheet])
        out, y, share = {}, 0, {}
        for r in under(root, "row"):
            y = int(r.getAttribute("r") or y + 1)
            r.setAttribute("r", str(y))
            x, line = 0, {}
            for c in kids(r, "c"):
                x = Spot(c.getAttribute("r")).n[1] if c.getAttribute("r") else x + 1
                c.setAttribute("r", letters(x) + str(y))
                line[x] = c
                for f in kids(c, "f"):
                    if f.getAttribute("t") == "shared":
                        i = f.getAttribute("si")
                        if words_of(f):
                            share[i] = (words_of(f), y, x)
                        elif i in share:
                            write(f, carried(share[i][0], y - share[i][1], x - share[i][2]))
                        for k in ("t", "si", "ref"):
                            if f.hasAttribute(k):
                                f.removeAttribute(k)
            out[y] = (r, line)
        self.parts[sheet] = out
        return out

    def which(self, c):
        said = str(c.get("sheet") or "")
        if not said:
            if len(self.sheets) > 1 and any(k in c for k in ("cell", "after", "remove", "sort")):
                raise Sorry("Say which sheet: %s." % ", ".join(self.sheets))
            return next(iter(self.sheets))
        hit = next((n for n in self.sheets if n.lower() == said.lower()), None)
        if not hit:
            raise Sorry("There is no sheet '%s'. There are: %s." % (said[:60], ", ".join(self.sheets)))
        return hit

    def now(self, sheet, axis, n):
        """Where a row or column that was read as n stands now."""
        for s, a, at, k in self.moves:
            if s == sheet and a == axis:
                if k < 0 and n == at:
                    raise Sorry("That one is already taken out.")
                n += k if n >= at else 0
        return n

    def text(self, c):
        """What a cell says, or None for a number."""
        t = c.getAttribute("t")
        if t == "s" and self.shared:
            i = "".join(words_of(v) for v in kids(c, "v"))
            all_ = kids(self.z.xml(self.shared).documentElement, "si")
            return Line(all_[int(i)], "si").text if i.isdigit() and int(i) < len(all_) else ""
        if t == "inlineStr":
            return "".join(words_of(x) for x in under(c, "t"))
        return "".join(words_of(v) for v in kids(c, "v")) if t in ("str", "e") else None

    def cell(self, sheet, y, x, look=None):
        rows = self.grid(sheet)
        if y not in rows:
            data = under(self.z.xml(self.sheets[sheet]), "sheetData")[0]
            r = new(data, "row")
            r.setAttribute("r", str(y))
            after = [n for n in rows if n > y]
            data.insertBefore(r, rows[min(after)][0] if after else None)
            rows[y] = (r, {})
        r, line = rows[y]
        if x not in line:
            c = new(r, "c")
            c.setAttribute("r", letters(x) + str(y))
            if look:
                c.setAttribute("s", look)
            after = [n for n in line if n > x]
            r.insertBefore(c, line[min(after)] if after else None)
            line[x] = c
            if r.hasAttribute("spans"):
                r.removeAttribute("spans")
        return line[x]

    def set(self, sheet, y, x, v, look=None):
        c = self.cell(sheet, y, x, look)
        for e in kids(c, "f", "v", "is"):
            c.removeChild(e)
        for k in ("t", "cm", "vm"):
            if c.hasAttribute(k):
                c.removeAttribute(k)
        self.dirty.add((sheet, y, x))
        if v is None or v == "":
            return
        if isinstance(v, str) and v.strip().startswith("="):
            f = v.strip()[1:]
            names = set(re.findall(r"([A-Za-z_][\w.]*)\s*\(", re.sub(r'"[^"]*"', "", f)))
            if {n.upper() for n in names} - MAY or re.search(r"[|\[\]{}#@]|://", f):
                raise Sorry("I set only plain formulas (%s). '%s' is none." % (", ".join(sorted(MAY)), v[:80]))
            f = "".join(p if p.startswith('"') else p.upper() if "!" not in p else p for p in re.split(r'("[^"]*")', f))
            c.appendChild(new(c, "f", f))
            return
        n, s = None, "" if isinstance(v, (int, float, bool)) else v.strip()
        if isinstance(v, bool):
            s = "yes" if v else "no"
        elif isinstance(v, (int, float)):
            n = v
        elif re.fullmatch(r"\d{4}-\d\d-\d\d", s) and c.getAttribute("s") in self.days:
            try:
                n = (datetime.date(*map(int, s.split("-"))) - self.zero).days
            except ValueError:
                pass
        elif re.fullmatch(r"-?(0|[1-9]\d{0,14})(\.\d+)?|-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?", s):
            n = float(s.replace(",", ""))
        elif re.fullmatch(r"\(?-?\s*[$\u20ac\u00a3]\s*-?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?\)?", s):
            n = float(re.sub(r"[^\d.]", "", s)) * (-1 if "-" in s or s.startswith("(") else 1)
        if n is not None and n == n and abs(n) < 1e15:
            c.appendChild(new(c, "v", str(int(n)) if n == int(n) else repr(n)))
        else:
            c.setAttribute("t", "inlineStr")
            i = new(c, "is")
            i.appendChild(new(c, "t", str(v if s != "yes" and s != "no" or not isinstance(v, bool) else s).replace("**", "")))
            c.appendChild(i)

    def formula(self, c):
        return next((words_of(f) for f in kids(c, "f")), "")

    def shift(self, sheet, axis, at, k, first=False):
        """Everything behind `at` moves by k, in this sheet and wherever something points at it."""
        rows = self.grid(sheet)
        part, root = self.sheets[sheet], self.z.xml(self.sheets[sheet])
        links = self.z.links(part)
        if axis == 1:
            for kind, p in links.values():
                if kind == "table":
                    a, b = [Spot(s).n[1] for s in self.z.xml(p).documentElement.getAttribute("ref").split(":")]
                    if a < at <= b + (1 if k > 0 else 0):
                        raise Sorry("That is a table with fixed columns. Add the column in Excel, or put it beside the table.")
        go = lambda f, here: shifted(f, here, sheet, axis, at, k, first)
        if k < 0:   # what goes, goes first
            if axis == 0 and at in rows:
                r = rows.pop(at)[0]
                r.parentNode.removeChild(r)
            for r, line in rows.values() if axis == 1 else []:
                if at in line:
                    c = line.pop(at)
                    r.removeChild(c)
        for name in self.sheets:
            for y, (r, line) in self.grid(name).items():
                for x, c in line.items():
                    for f in kids(c, "f"):
                        old = words_of(f)
                        to = go(old, name)
                        if to != old:
                            write(f, to)
                            self.dirty.add((name, y, x))
        self.dirty = {(s, y + k if s == sheet and axis == 0 and y >= at else y, x + k if s == sheet and axis == 1 and x >= at else x) for s, y, x in self.dirty}
        fresh = {}
        for y, (r, line) in rows.items():
            y2 = y + k if axis == 0 and y >= at else y
            r.setAttribute("r", str(y2))
            if axis == 1 and r.hasAttribute("spans"):
                r.removeAttribute("spans")
            line = {x + k if axis == 1 and x >= at else x: c for x, c in line.items()}
            for x, c in line.items():
                c.setAttribute("r", letters(x) + str(y2))
            fresh[y2] = (r, line)
        self.parts[sheet] = fresh
        # What else names places: marks, rules, merged cells, filters, notes, tables, pictures, charts, names.
        for name in self.sheets:
            for e in under(self.z.xml(self.sheets[name]), "conditionalFormatting", "dataValidation"):
                self.rule(e, name, sheet, axis, at, k, first)
        for e in under(root, *("dimension selection pane mergeCell conditionalFormatting dataValidation autoFilter sortState sortCondition hyperlink protectedRange ignoredError f".split())):
            for a in ("ref", "sqref", "activeCell", "topLeftCell"):
                if e.hasAttribute(a):
                    to = self.places(e.getAttribute(a), axis, at, k, first and a == "sqref")
                    if to:
                        e.setAttribute(a, to)
                    elif e.localName in ("mergeCell", "conditionalFormatting", "dataValidation", "hyperlink", "protectedRange", "ignoredError"):
                        box = e.parentNode
                        box.removeChild(e)
                        if not kids(box) and box is not root.documentElement:
                            box.parentNode.removeChild(box)
                        break
        for box in under(root, "mergeCells", "dataValidations"):
            if box.hasAttribute("count"):
                box.setAttribute("count", str(len(kids(box))))
        for e in under(root, "brk"):
            if over(e, "rowBreaks" if axis == 0 else "colBreaks") and int(e.getAttribute("id") or 0) >= at:
                e.setAttribute("id", str(int(e.getAttribute("id")) + k))
        for c in under(root, "col") if axis == 1 else []:
            a, b = int(c.getAttribute("min")), int(c.getAttribute("max"))
            if k < 0 and a == b == at:
                c.parentNode.removeChild(c)
                continue
            c.setAttribute("min", str(a + k if a >= at + (1 if k < 0 else 0) else a))
            c.setAttribute("max", str(min(16384, b + k) if b >= at or k > 0 and b == at - 1 else b))
        for box in under(root, "cols"):
            if not kids(box):
                box.parentNode.removeChild(box)
        for kind, p in links.values():
            if p not in self.z.names:
                continue
            if kind == "table":
                for e in under(self.z.xml(p), "table", "autoFilter", "sortState", "sortCondition"):
                    if e.hasAttribute("ref"):
                        e.setAttribute("ref", self.places(e.getAttribute("ref"), axis, at, k) or e.getAttribute("ref"))
            elif kind in ("comments", "threadedComment"):
                for e in under(self.z.xml(p), "comment", "threadedComment"):
                    to = self.places(e.getAttribute("ref"), axis, at, k)
                    if to:
                        e.setAttribute("ref", to)
                    else:
                        raise Sorry("There is a note on what you want to take out. Set its cells to nothing instead.")
            elif kind == "vmlDrawing":
                raise_ = lambda m: m.group(1) + str(int(m.group(2)) + (k if int(m.group(2)) >= at - 1 else 0)) + m.group(3)
                old = self.z.open[p].raw if p in self.z.open else self.z.z.read(p)
                self.z.open[p] = Raw(re.sub(r"(<x:%s>)\s*(\d+)\s*(</x:)" % ("Row" if axis == 0 else "Column"), raise_, old.decode("utf-8", "surrogateescape")).encode("utf-8", "surrogateescape"))
            elif kind == "drawing":
                for e in under(self.z.xml(p), "row" if axis == 0 else "col"):
                    if e.parentNode.localName in ("from", "to") and int(words_of(e) or 0) >= at - 1:
                        write(e, str(max(0, int(words_of(e)) + k)))
        for n in [n for n in self.z.names if re.fullmatch(r"xl/charts/chart[^/]*\.xml", n)]:
            for e in under(self.z.xml(n), "f"):
                write(e, go(words_of(e), ""))
        for e in under(self.z.xml(self.book), "definedName"):
            write(e, go(words_of(e), ""))
        for n in [n for n in self.z.names if re.fullmatch(r"xl/pivotCache/pivotCacheDefinition\d+\.xml", n)]:
            for e in under(self.z.xml(n), "worksheetSource"):
                if e.getAttribute("sheet") == sheet and e.hasAttribute("ref"):
                    e.setAttribute("ref", self.places(e.getAttribute("ref"), axis, at, k) or e.getAttribute("ref"))
        self.moves.append((sheet, axis, at, k))
        self.z.drop("xl/calcChain.xml")

    def rule(self, e, name, sheet, axis, at, k, first):
        """A colour rule or a list to choose from: its formulas are written for the first cell it covers, and stay so."""
        box = next(iter(kids(e, "sqref")), None)
        old = (words_of(box) if box is not None else e.getAttribute("sqref")).split()
        to = self.places(" ".join(old), axis, at, k, first).split() if name == sheet else old
        if not old or not to:
            return   # it goes, with all it covered
        a, b = Spot(old[0].split(":")[0]).n[axis], Spot(to[0].split(":")[0]).n[axis]

        def part(m):
            if not m.group(3) or (bare(m.group(2)) if m.group(2) else name) != sheet:
                return m.group()
            ends = [Spot(x) for x in m.group(3).split(":")]
            if name == sheet and all(x.n[axis] == a and not x.fix[axis] for x in ends):
                for x in ends:
                    x.n[axis] = b
                return (m.group(2) or "") + ":".join(map(str, ends))
            return shifted(m.group(), name, sheet, axis, at, k, first)
        for f in under(e, "formula", "formula1", "formula2", "f"):
            write(f, REF.sub(part, words_of(f)))
        if box is not None and name == sheet:
            write(box, " ".join(to))

    def places(self, all_, axis, at, k, first=False):
        return " ".join(p for p in (moved(r, axis, at, k, first) for r in all_.split()) if p)

    def counts(self, sheet, axis, n):
        """Does this row or column hold numbers, days or sums?"""
        rows = self.grid(sheet)
        line = rows[n][1].values() if axis == 0 and n in rows else [l[n] for _, l in rows.values() if n in l] if axis == 1 else []
        return any(self.formula(c) or kids(c, "v") and self.text(c) is None for c in line)

    def add(self, c, told):
        sheet, after, add = self.which(c), c["after"], c["add"]
        said = str(after).strip().upper()
        if not re.fullmatch(r"[1-9]\d{0,6}|[A-Z]{1,3}", said) or not isinstance(add, list) or not add:
            raise Sorry("In an Excel file 'after' is a row's number or a column's letters, and 'add' is the list of its cells.")
        axis = 0 if said.isdigit() else 1
        n = int(said) if axis == 0 else count(said)
        # "after 8", then "after 9", meant for the line just added: where 9 was the total, both go before it.
        while n > 1 and self.behind.get((sheet, axis, n - 1)) and any(re.match(r"(?i)(SUM|SUBTOTAL)\(", self.formula(cell) or "") for (y, x), cell in
                [((y, x), cell) for y, (_, l) in self.grid(sheet).items() for x, cell in l.items()] if (y, x)[axis] == self.now(sheet, axis, n)):
            n -= 1
        for cells in add if all(isinstance(r, list) for r in add) else [add]:
            before = self.now(sheet, axis, n) + self.behind.get((sheet, axis, n), 0)
            at = before + 1
            head = not self.counts(sheet, axis, before) and self.counts(sheet, axis, at)
            like = at if head else before   # not in the look of the heads
            rows = self.grid(sheet)
            looks = {}
            for y, (r, line) in rows.items():
                for x, cell in line.items():
                    if (y, x)[axis] == like:
                        looks[(y, x)[1 - axis]] = (cell.getAttribute("s"), self.formula(cell))
            # A column where each formula is the one before carried on, like a balance: what comes behind goes on from the new one.
            step = lambda f: carried(f, 1 - axis, axis)
            chain = set()
            for i, (_, f) in looks.items():
                nxt = rows.get(at, (None, {}))[1].get(i) if axis == 0 else rows.get(i, (None, {}))[1].get(at)
                if f and not head and nxt is not None and self.formula(nxt) == step(f):
                    chain.add(i)
            # A total that shows what is left (=E8, the last line of a balance): it shows the new last line then.
            shows = {}
            for i in looks:
                nxt = rows.get(at, (None, {}))[1].get(i) if axis == 0 else rows.get(i, (None, {}))[1].get(at)
                m = None if head or nxt is None or i in chain else re.fullmatch(r"\+?\$?[A-Z]{1,3}\$?\d{1,7}", self.formula(nxt) or "")
                if m and Spot(m.group().lstrip("+")).n == ([before, i] if axis == 0 else [i, before]):
                    shows[i] = Spot(m.group().lstrip("+"))
                    shows[i].n[axis] = at
            row_look = {k: v for k, v in rows[like][0].attributes.items() if k in ("s", "customFormat", "ht", "customHeight")} if axis == 0 and like in rows else {}
            self.shift(sheet, axis, at, 1, head)
            self.behind[sheet, axis, n] = self.behind.get((sheet, axis, n), 0) + 1
            by = at - like if not head else -1   # where it stands now: the look came from the row that moved down by one
            for i in sorted(set(range(1, len(cells) + 1)) | set(looks)):
                look, f = looks.get(i, ("", ""))
                v = cells[i - 1] if i <= len(cells) else None
                y, x = (at, i) if axis == 0 else (i, at)
                if v is None and f:
                    f = shifted(f, sheet, sheet, axis, at, 1, head)
                    self.set(sheet, y, x, None, look)
                    cell = self.cell(sheet, y, x)
                    f = carried(f, by if axis == 0 else 0, by if axis == 1 else 0)
                    cell.appendChild(new(cell, "f", f))
                    if i in chain:
                        behind = self.cell(sheet, *((at + 1, i) if axis == 0 else (i, at + 1)))
                        write(kids(behind, "f")[0], step(f))
                        self.dirty.add((sheet,) + ((at + 1, i) if axis == 0 else (i, at + 1)))
                elif v is not None or look:
                    self.set(sheet, y, x, v, look)
            for i, spot in shows.items():
                y, x = (at, i) if axis == 0 else (i, at)
                new_ = self.grid(sheet).get(y, (None, {}))[1].get(x)
                if new_ is not None and (self.formula(new_) or kids(new_, "v")):
                    y, x = (at + 1, i) if axis == 0 else (i, at + 1)
                    write(kids(self.cell(sheet, y, x), "f")[0], str(spot))
                    self.dirty.add((sheet, y, x))
            if axis == 0 and at in self.grid(sheet):
                for k, v in row_look.items():
                    self.grid(sheet)[at][0].setAttribute(k, v)
            told.append("new %s %s: %s" % ("row" if axis == 0 else "column", at if axis == 0 else letters(at), " | ".join("" if v is None else str(v) for v in cells)[:200]))

    def remove(self, c, told):
        sheet, said = self.which(c), str(c["remove"]).strip().upper()
        if not re.fullmatch(r"[1-9]\d{0,6}|[A-Z]{1,3}", said):
            raise Sorry("In an Excel file 'remove' is a row's number or a column's letters.")
        axis = 0 if said.isdigit() else 1
        self.shift(sheet, axis, self.now(sheet, axis, int(said) if axis == 0 else count(said)), -1)
        told.append("taken out: %s %s" % ("row" if axis == 0 else "column", said))

    def sort(self, c, told):
        """Rows in a new order, each whole: what a formula takes from its own row goes along. The total stays below."""
        sheet, by, m = self.which(c), str(c["sort"]).strip().upper(), re.fullmatch(r"\s*(\d+)\s*[:-]\s*(\d+)\s*", str(c.get("rows") or ""))
        if not re.fullmatch(r"[A-Z]{1,3}", by) or not m:
            raise Sorry("To sort, say the column (\"B\") and the rows without the heads and the total (\"2:9\").")
        x = self.now(sheet, 1, count(by))
        first, last = self.now(sheet, 0, int(m.group(1))), self.now(sheet, 0, int(m.group(2)))
        rows, root = self.grid(sheet), self.z.xml(self.sheets[sheet])
        inside = lambda ref: any(first <= (e.n[0] or 0) <= last for e in map(Spot, ref.split(":")))
        links = self.z.links(self.sheets[sheet]).values()
        if any(inside(e.getAttribute("ref")) for e in under(root, "mergeCell")) or any(inside(e.getAttribute("ref")) for k, p in links if k in ("comments", "threadedComment") for e in under(self.z.xml(p), "comment", "threadedComment")):
            raise Sorry("There are joined cells or notes in those rows, so I cannot sort them. Excel can.")
        there = [y for y in sorted(rows) if first <= y <= last]
        for y in there:
            for cell in rows[y][1].values():
                for s, r in refs(self.formula(cell), sheet):
                    if s == sheet and first <= (Spot(r.split(":")[0]).n[0] or 0) <= last and Spot(r.split(":")[0]).n[0] != y:
                        raise Sorry("Those rows count with each other, like a balance. Sorted, they would be wrong.")
        down = c.get("down") is True

        def key(y):
            cell = rows[y][1].get(x)
            words = self.text(cell) if cell is not None else ""
            v = self.value(cell) if words is None else None
            return (0, v, "") if v is not None else (1, 0, words.lower()) if words else (2, 0, "")
        full = [y for y in there if key(y)[0] < 2]
        order = sorted(full, key=key, reverse=down) + [y for y in there if key(y)[0] == 2]
        box = rows[there[0]][0].parentNode if there else None
        was = {y: rows.pop(y) for y in there}
        behind = was[there[-1]][0].nextSibling if there else None
        for y in there:
            box.removeChild(was[y][0])
        for to, y in zip(there, order):
            r, line = was[y]
            r.setAttribute("r", str(to))
            for col, cell in line.items():
                cell.setAttribute("r", letters(col) + str(to))
                for f in kids(cell, "f"):
                    write(f, carried(words_of(f), to - y, 0))
                self.dirty.add((sheet, to, col))
            box.insertBefore(r, behind)
            rows[to] = (r, line)
        told.append("rows %s to %s sorted by %s%s" % (m.group(1), m.group(2), by, ", the greatest first" if down else ""))

    def work(self, changes):
        for name in self.sheets:
            self.grid(name)
        told = []
        before = {id(c): self.value(c) for n in self.sheets for _, l in self.grid(n).values() for c in l.values() if self.formula(c)}
        for c in changes:
            if "find" in c:
                lines = [Line(si, "si") for si in kids(self.z.xml(self.shared).documentElement, "si")] if self.shared in self.z.names else []
                lines += [Line(i, "is") for n in self.sheets for i in under(self.z.xml(self.sheets[n]), "is")]
                swap(lines, c, told)
            elif "cell" in c and "to" in c:
                sheet, said = self.which(c), str(c["cell"]).strip().upper().replace("$", "")
                if not re.fullmatch(CELL, said):
                    raise Sorry("'%s' is no cell. One is named like B5." % said[:40])
                at = Spot(said)
                y, x = self.now(sheet, 0, at.n[0]), self.now(sheet, 1, at.n[1])
                v = c["to"]
                if isinstance(v, str) and v.strip().startswith("="):
                    for s, a, p, k in self.moves:
                        v = shifted(v, sheet, s, a, p, k)
                old = self.grid(sheet).get(y, (None, {}))[1].get(x)
                was = "" if old is None else self.text(old) if self.text(old) is not None else self.value(old)
                self.set(sheet, y, x, v)
                told.append("%s: '%s' -> '%s'" % (said, "" if was is None else was, "" if v is None else v))
            elif "after" in c and "add" in c:
                self.add(c, told)
            elif "sort" in c:
                self.sort(c, told)
            elif "remove" in c:
                self.remove(c, told)
            else:
                raise Sorry("In an Excel file a change is cell and to, after and add, remove, sort and rows, or find and replace.")
        self.heads()
        return told, self.recount(before)

    def without_hidden(self, told):
        """Hidden sheets go. What counted with them keeps the figure it shows now."""
        book = next(n for n in self.z.names if n.endswith("workbook.xml"))
        root, links = self.z.xml(book), self.z.links(book)
        all_ = under(root, "sheet")
        out = [e for e in all_ if e.getAttribute("state") in ("hidden", "veryHidden")]
        rows = sorted((s, y) for s in self.sheets for y, (r, line) in self.grid(s).items() if r.getAttribute("hidden") in ("1", "true") and line and s not in [e.getAttribute("name") for e in out])
        cols = [s for s in self.sheets if s not in [e.getAttribute("name") for e in out] and any(c.getAttribute("hidden") in ("1", "true") for c in under(self.z.xml(self.sheets[s]), "col"))]
        if out:
            names = [e.getAttribute("name") for e in out]
            hits = lambda f: any(s in names for s, _ in refs(f, "")) or any(re.search(r"(?i)(?<![\w.])%s(?![\w.(])" % re.escape(w), f) for w in named)
            named = []
            order = [all_.index(e) for e in all_ if e not in out]
            for d in under(root, "definedName"):
                own = d.getAttribute("localSheetId")
                if any(s in names for s, _ in refs(words_of(d), "")) or own and int(own) not in order:
                    named.append(d.getAttribute("name"))
                    d.parentNode.removeChild(d)
                elif own:
                    d.setAttribute("localSheetId", str(order.index(int(own))))
            fixed = 0
            for s in [s for s in self.sheets if s not in names]:
                for y, (r, line) in self.grid(s).items():
                    for cell in line.values():
                        f = self.formula(cell)
                        if f and hits(f):
                            if any(e.getAttribute("t") == "array" or e.getAttribute("ref") for e in kids(cell, "f")):
                                raise Sorry("The sheet %s counts with a hidden one in a way I cannot loosen." % s)
                            for e in kids(cell, "f"):
                                cell.removeChild(e)
                            fixed += 1
                for e in [e for e in under(self.z.xml(self.sheets[s]), "dataValidation", "cfRule") if any(hits(words_of(f)) for f in under(e, "formula", "formula1", "formula2"))]:
                    e.parentNode.removeChild(e)
            for e in out:
                part = links[PowerPoint.rel(e)][1]
                e.parentNode.removeChild(e)
                self.sheets.pop(e.getAttribute("name"), None)
                self.z.drop(part)
            for v in under(root, "workbookView"):
                for a in ("activeTab", "firstSheet"):
                    v.hasAttribute(a) and v.removeAttribute(a)
            self.z.drop("xl/calcChain.xml")
            self.z.drop("docProps/app.xml")   # it lists the sheets by name
            told.append("the hidden sheets: " + ", ".join(names) + ("; %d figures that counted with them stand there as plain figures now" % fixed if fixed else ""))
        if rows or cols:
            raise Sorry("There are hidden %s in it. They may count in the sums, so ask the person: take them out (remove), or show them?" % " and ".join(
                (["rows (%s)" % ", ".join("%s %d" % r for r in rows[:20])] if rows else []) + (["columns in " + ", ".join(cols)] if cols else [])))

    def heads(self):
        """A table's list of columns says what its head cells say, or Excel calls the file broken."""
        for name, part in self.sheets.items():
            for kind, p in self.z.links(part).values():
                if kind == "table" and p in self.z.names:
                    t = self.z.xml(p).documentElement
                    a = Spot(t.getAttribute("ref").split(":")[0]).n
                    if t.getAttribute("headerRowCount") == "0":
                        continue
                    for i, col in enumerate(under(t, "tableColumn")):
                        c = self.grid(name).get(a[0], (None, {}))[1].get(a[1] + i)
                        s = self.text(c) if c is not None else None
                        if s and "_x" not in col.getAttribute("name") and "\n" not in s and s != col.getAttribute("name"):
                            col.setAttribute("name", s)

    def value(self, c):
        v = "".join(words_of(v) for v in kids(c, "v"))
        try:
            return float(v) if c.getAttribute("t") in ("", "n") and v else None
        except ValueError:
            return None

    def recount(self, before):
        """Sums that something changed for are counted anew. One that cannot be counted here loses its old number: Excel counts it
        when the file is opened."""
        every = [(n, y, x, c, self.formula(c)) for n in self.sheets for y, (_, l) in self.grid(n).items() for x, c in l.items() if self.formula(c)]
        if self.dirty and every:
            seen = {n: [] for n in self.sheets}
            for n, y, x in self.dirty:
                seen[n].append((y, x))
            asks = []
            for n, y, x, c, f in every:
                boxes, unknown = [], bool(re.search(r"\[|(?i:INDIRECT|OFFSET|NOW|TODAY|RAND)", f)) or bool(set(re.findall(r"[A-Za-z_]\w*(?![\w(!.:])", re.sub(r'"[^"]*"|\'[^\']*\'', "", REF.sub("", f)))) - {"TRUE", "FALSE"})
                for s, r in refs(f, n):
                    a, b = Spot(r.split(":")[0]).n, Spot(r.split(":")[-1]).n
                    boxes.append((s, a[0] or 1, a[1] or 1, b[0] or 1 << 21, b[1] or 1 << 15))
                asks.append([n, y, x, c, boxes, unknown])
            stale, again = {(n, y, x) for n, y, x in self.dirty}, True
            while again:
                again = False
                for n, y, x, c, boxes, unknown in asks:
                    if (n, y, x) not in stale and (unknown or any(a <= p <= b2 and l <= q <= r for s, a, l, b2, r in boxes for p, q in seen.get(s, []))):
                        stale.add((n, y, x))
                        seen[n].append((y, x))
                        again = True
            m, left = counter(), {(n, y, x): (c, f) for n, y, x, c, f in every if (n, y, x) in stale}
            for c, _ in left.values():
                for v in kids(c, "v"):
                    c.removeChild(v)
                if c.hasAttribute("t"):
                    c.removeAttribute("t")

            def of_others(f, name):
                """What stands in other sheets, as numbers; nothing yet when one there is not counted."""
                def one(g):
                    if not g.group(2) or bare(g.group(2)) == name:
                        return g.group() if not g.group(2) else g.group(3)
                    s = next((n for n in self.sheets if n.lower() == bare(g.group(2)).lower()), None)
                    ends = [Spot(e) for e in g.group(3).split(":")]
                    if s is None or None in ends[0].n + ends[-1].n or (ends[-1].n[0] - ends[0].n[0] + 1) * (ends[-1].n[1] - ends[0].n[1] + 1) > 2000:
                        raise ValueError
                    got = []
                    for y in range(ends[0].n[0], ends[-1].n[0] + 1):
                        for x in range(ends[0].n[1], ends[-1].n[1] + 1):
                            if (s, y, x) in left:
                                raise ValueError
                            c = self.grid(s).get(y, (None, {}))[1].get(x)
                            got.append(self.value(c) if c is not None else None)
                    got = ["(%s)" % format(v, "f") if v == round(v, 6) else "(%r)" % v for v in got if v is not None]
                    return ",".join(got) or "0"
                return REF.sub(one, f)

            def turn(name):
                mine = [(y, x) + left[n, y, x] for n, y, x in left if n == name]
                if not mine or not m:
                    return False
                grid = self.grid(name)
                rows = [[] for _ in range(min(max(grid), 200000))]
                for y, (_, l) in grid.items():
                    if y <= len(rows) and l:
                        rows[y - 1] = [None] * max(l)
                        for x, c in l.items():
                            try:
                                v = self.value(c)
                                rows[y - 1][x - 1] = "=" + of_others(self.formula(c), name) if (name, y, x) in left else m.Words(self.text(c)) if v is None and self.text(c) else v
                            except ValueError:
                                rows[y - 1][x - 1] = "=?"   # whatever counts with it waits too
                sums, some = m.Sums(rows), False
                for y, x, c, f in mine:
                    try:
                        try:
                            kind, v = m.kept(sums.result(y - 1, x - 1))
                        except m.Fault as e:
                            kind, v = "e", str(e)
                        c.appendChild(new(c, "v", v))
                        if kind:
                            c.setAttribute("t", kind)
                        del left[name, y, x]
                        some = True
                    except (ValueError, TypeError):
                        pass
                return some
            while any([turn(name) for name in self.sheets]):
                pass
            self.open = [("" if len(self.sheets) == 1 else n + "!") + letters(x) + str(y) for n, y, x in left]
            book = self.z.xml(self.book).documentElement
            calc = kids(book, "calcPr")
            if not calc:
                calc = [new(book, "calcPr")]
                behind = [e for e in kids(book) if e.localName in ("oleSize", "customWorkbookViews", "pivotCaches", "smartTagPr", "smartTagTypes", "webPublishing", "fileRecoveryPr", "webPublishObjects", "extLst")]
                book.insertBefore(calc[0], behind[0] if behind else None)
            calc[0].setAttribute("fullCalcOnLoad", "1")
            if any(kids(c, "f") for _, _, _, c, _ in every):
                self.z.drop("xl/calcChain.xml")
        out = {}
        for n, y, x, c, f in sorted(every, key=lambda e: ":" not in e[4]):   # the sums first
            v = self.value(c)
            v = "".join(words_of(e) for e in kids(c, "v")) if v is None and c.getAttribute("t") in ("str", "e") else v
            if v is not None and v != before.get(id(c)) and len(out) < 20:
                out[("" if len(self.sheets) == 1 else n + "!") + letters(x) + str(y)] = round(v, 2) if isinstance(v, float) else v
        return out


class Raw:
    """A part that is no plain XML, changed as text."""

    def __init__(self, raw):
        self.raw = raw

    def toxml(self, encoding=None):
        return self.raw


# --- plain text ---

class Text:
    def __init__(self, path):
        with open(path, "rb") as f:
            data = f.read(PART + 1)
        if len(data) > PART:
            raise Sorry("That file is too big for me to change.")
        for self.code in ("utf-8-sig" if data.startswith(b"\xef\xbb\xbf") else "utf-8", "utf-16" if data[:2] in (b"\xff\xfe", b"\xfe\xff") else "cp1252"):
            try:
                self.text = data.decode(self.code)
                break
            except UnicodeDecodeError:
                continue
        else:
            raise Sorry("I cannot read the letters of that file.")
        self.end = "\r\n" if "\r\n" in self.text else "\n"
        self.text, self.behind = self.text.replace("\r\n", "\n"), {}
        self.ending = os.path.splitext(path)[1].lower()

    def work(self, changes):
        told = []
        for c in changes:
            lines = self.text.split("\n")
            if "find" in c:
                find, to = str(c["find"]), str(c.get("replace") or "")
                s = (whole if c.get("black") else spots)(self.text, find)
                if not s and c.get("black"):
                    continue
                if not s:
                    raise Sorry("'%s' does not stand in the file. Read it and take the words as they stand there." % find[:100])
                if len(s) > 1 and not c.get("everywhere"):
                    raise Sorry("'%s' stands there %d times. Take more words around the right one, or say everywhere." % (find[:100], len(s)))
                for a, b in reversed(s):
                    self.text = self.text[:a] + to + self.text[b:]
                told.append("'%s' -> '%s'%s" % (find[:100], to[:100], " (%d times)" % len(s) if len(s) > 1 else ""))
                continue
            said = str(c.get("after") if "add" in c else c.get("remove") or "")
            if not said:
                raise Sorry("In a text file a change is find and replace, after and add, or remove.")
            i = one_of([(l, i) for i, l in enumerate(lines)], said, "line") + (self.behind.get(tidy(said), 0) if "add" in c else 0)
            if "add" in c:
                add = c["add"]
                if isinstance(add, list):
                    rows = add if add and all(isinstance(r, list) for r in add) else [add]
                    mark = "\t" if self.ending == ".tsv" else max(",;\t", key=lines[0].count)
                    buf = io.StringIO()
                    csv.writer(buf, delimiter=mark, lineterminator="\n").writerows([["" if x is None else x for x in r] for r in rows])
                    add = buf.getvalue()[:-1]
                fresh = str(add).replace("\r\n", "\n").split("\n")
                lines[i + 1:i + 1] = fresh
                self.behind[tidy(said)] = self.behind.get(tidy(said), 0) + len(fresh)
                told += ["new line: " + l[:200] for l in fresh]
            else:
                del lines[i]
                told.append("taken out: " + said[:200])
            self.text = "\n".join(lines)
        return told, {}

    def whole(self):
        try:
            return self.text.replace("\n", self.end).encode(self.code)
        except UnicodeEncodeError:
            return self.text.replace("\n", self.end).encode("utf-8-sig")


# --- without what nobody sees ---

def gone(e):
    e.parentNode is not None and e.parentNode.removeChild(e)


def unwrap(e):
    while e.firstChild:
        e.parentNode.insertBefore(e.firstChild, e)
    gone(e)


def clean(kind, z, told):
    """A copy that says no more than one sees: no comments, hidden words, sheets or slides, struck-out words, speaker notes, names of who wrote it."""
    n0 = len(told)
    on = ("1", "true")

    def dropped(pattern, says):
        parts = [n for n in z.names if re.fullmatch(pattern, n) and n not in z.gone]
        for n in parts:
            z.drop(n)
        if parts:
            told.append(says)
    if isinstance(kind, PowerPoint):
        hidden = [i for i, (n, _) in enumerate(kind.slides, 1) if i not in kind.out and z.xml(n).documentElement.getAttribute("show") in ("0", "false")]
        for i in hidden:
            kind.remove({"remove": "slide %d" % i}, told)
        dropped(r"ppt/notesSlides/[^/]+\.xml", "the speaker notes")
        dropped(r"ppt/(comments/[^/]+|commentAuthors|authors)\.xml", "the comments")
    elif isinstance(kind, Word):
        struck = marked = hidden = 0
        for n in kind.parts:
            doc = z.xml(n)
            for e in under(doc, "commentRangeStart", "commentRangeEnd"):
                gone(e)
            for e in under(doc, "commentReference"):
                gone(e.parentNode if e.parentNode.localName == "r" and not under(e.parentNode, "t") else e)
            for e in under(doc, "rPrChange", "pPrChange", "sectPrChange", "tblPrChange", "trPrChange", "tcPrChange", "tblGridChange", "moveFromRangeStart", "moveFromRangeEnd", "moveToRangeStart", "moveToRangeEnd"):
                gone(e)
            for p in under(doc, "p"):   # a paragraph whose end was struck out runs on into the next
                mark = [d for pr in kids(p, "pPr") for r in kids(pr, "rPr") for d in kids(r, "del", "moveFrom")]
                nxt = p.nextSibling
                while nxt is not None and nxt.nodeType != nxt.ELEMENT_NODE:
                    nxt = nxt.nextSibling
                if mark:
                    struck += 1
                    gone(mark[0])
                    if nxt is not None and nxt.localName == "p":
                        for e in [e for e in kids(p) if e.localName != "pPr"]:
                            nxt.insertBefore(e, next((x for x in kids(nxt) if x.localName != "pPr"), None))
                        gone(p)
            for r in under(doc, "tr"):
                if any(kids(pr, "del") for pr in kids(r, "trPr")):
                    struck += 1
                    gone(r)
            for e in under(doc, "del", "moveFrom"):
                if e.parentNode is not None:
                    struck += 1
                    gone(e)
            for e in under(doc, "ins", "moveTo"):
                if e.parentNode is not None:
                    marked += 1
                    gone(e) if e.parentNode.localName in ("rPr", "trPr") else unwrap(e)
            for r in under(doc, "r"):
                v = [x for pr in kids(r, "rPr") for x in kids(pr, "vanish")]
                if v and v[0].getAttribute(v[0].prefix + ":val") not in ("0", "false", "off"):
                    hidden += 1
                    gone(r)
        told += [w for k, w in ((struck, "the struck-out words"), (marked, "the marks on what is new; the words stay"), (hidden, "the hidden words")) if k]
        dropped(r"word/(comments\w*|people)\.xml", "the comments")
    elif isinstance(kind, Excel):
        kind.without_hidden(told)
        for n in z.names:
            if re.fullmatch(r"xl/worksheets/[^/]+\.xml", n) and n not in z.gone and any(k in ("comments", "threadedComment") for k, _ in z.links(n).values()):
                drawn = {i for i, (k, p) in z.links(n).items() if k == "vmlDrawing"}
                for e in under(z.xml(n), "legacyDrawing"):
                    if PowerPoint.rel(e) in drawn:
                        gone(e)
                for p in [p for k, p in z.links(n).values() if k == "vmlDrawing"]:
                    z.drop(p)
        dropped(r"xl/(comments\d*|comments/[^/]+|threadedComments/[^/]+|persons/[^/]+)\.xml", "the notes on the cells")
    who = 0
    for n, tags in (("docProps/core.xml", ("creator", "lastModifiedBy")), ("docProps/app.xml", ("Company", "Manager"))):
        for e in under(z.xml(n), *tags) if n in z.names and n not in z.gone else []:
            who += bool(words_of(e).strip())
            write(e, "")
    if who:
        told.append("the names of who wrote it")
    dropped(r"docProps/custom\.xml", "the file's own labels")
    if len(told) == n0:
        raise Sorry("There is nothing in it that one does not see. Their own file can go as it is.")
    told[n0:] = ["taken out: " + w for w in told[n0:]]
    z.tidy_up()


BAR = "\u2588" * 5


def to_black(changes):
    """The words that are to be really gone, the longest first, so that a part of one is not taken out before the whole."""
    out = []
    for c in changes:
        w = c.get("black_out")
        out += [str(x).strip() for x in (w if isinstance(w, list) else [w]) if x is not None and str(x).strip()]
    return sorted(dict.fromkeys(out), key=len, reverse=True)


def in_black(words, there):
    """The changes that black them out. Words that stand nowhere are told, and stop nothing, as long as one was found."""
    if words and not there:
        raise Sorry("None of these words stands in it: %s. Read it and take them as they stand there." % ", ".join("'%s'" % w[:60] for w in words[:10]))
    return [{"find": w, "replace": BAR, "everywhere": True, "black": True} for w in words if w in there]


def still_there(pack, words):
    """Where in a finished copy a blacked-out word stands all the same: a title, a picture's name, the note of a chart."""
    out = {}
    for n in pack.names:
        if n.endswith((".xml", ".rels")):
            raw = pack.raw(n)
            flat = html.unescape(re.sub(r"<[^>]*>", "", raw.decode("utf-8", "replace")) + " " + " ".join(re.findall(r'"([^"<>]*)"', raw.decode("utf-8", "replace")))).lower()
            for w in words:
                if re.search(WHOLE(w.lower()), flat):
                    out.setdefault(w, []).append(n)
    return out


def by_program(path, black):
    """What the app's own program tells of a PDF, and the clean copy it makes; of a photo only with words to black out."""
    made = counter()
    p = made and made.program()
    with tempfile.TemporaryDirectory(prefix="openrappter-pdf-") as at:
        to = os.path.join(at, "copy")
        try:
            r = p and subprocess.run([p, "--pdf-unseen", path, to] + (["black"] if black else []), input=json.dumps(black).encode() if black else b"", capture_output=True, timeout=170)
            told = json.loads(r.stdout.decode("utf-8", "replace")) if r and r.returncode == 0 else None
        except (OSError, ValueError, subprocess.TimeoutExpired):
            told = None
        if told is None:
            raise Sorry("I could not make such a copy of this file here. That works on a Mac only.")
        if told.get("error"):
            raise Sorry(told["error"])
        with open(to, "rb") as f:
            data = f.read()
    return told, data


def in_black_told(told, black):
    out = []
    if black:
        did = told.get("blacked") or []
        if not any(b["times"] for b in did):
            raise Sorry("None of these words stands in it: %s. Read it and take them as they stand there." % ", ".join("'%s'" % w[:60] for w in black[:10]))
        out += ["blacked out, really gone: '%s', %d times, on page %s" % (b["words"][:100], b["times"], ", ".join(map(str, b["pages"]))) for b in did if b["times"]]
        missing = [b["words"][:60] for b in did if not b["times"]]
        if missing:
            out.append("NOT found, so not blacked out: %s. Say so." % ", ".join("'%s'" % w for w in missing))
        out.append("The person should look at every page of the copy before it goes out: the same name can stand there in another spelling, or in a picture.")
    return out


def pdf_clean(path, changes):
    """A PDF drawn anew, without what nobody sees. Pages with covered words become a picture: only that is sure to hold nothing of them."""
    black = to_black(changes)
    if not all(c.get("clean") or c.get("black_out") for c in changes):
        raise Sorry("In a PDF I can only black out words (black_out) and take out what goes along unseen (clean). To change its words, offer to write it anew with MakeFile; a form is filled in with FillForm.")
    told, data = by_program(path, black)
    out = in_black_told(told, black)
    if black:
        out.append("These pages are pictures now: they look the same, but their words can no longer be searched or copied.")
    out.append("taken out: who wrote it and with what program")
    if told.get("notes"):
        out.append("taken out: notes (%d)" % len(told["notes"]))
    if told.get("files"):
        out.append("taken out: files packed into it (%d)" % told["files"])
    if told.get("photos"):
        out.append("taken out: what the camera wrote into the photos, the place and the time")
    if told.get("covered"):
        pages = [c["page"] for c in told["covered"]]
        out.append("really gone now: words that could not be seen but be copied out, on page %s. %s a picture now: it looks the same, but its words can no longer be searched or copied." % (", ".join(map(str, pages)), "These pages are" if len(pages) > 1 else "That page is"))
    lost = [w for w in told.get("lost", []) if w != "the signature"]
    if lost:
        out.append("the copy no longer has: " + ", ".join(lost) + ". Say so.")
    return (out, {}), data, "the signature" in told.get("lost", []), []


class Photo:
    """A photo without what the camera wrote into it. The picture itself is not touched, and it stays upright."""

    def __init__(self, path):
        self.path = path
        with open(path, "rb") as f:
            self.raw = f.read()

    def drawn(self):
        made = counter()
        p = made and made.program()
        with tempfile.TemporaryDirectory(prefix="openrappter-photo-") as at:
            to = os.path.join(at, "photo.jpg")
            try:
                ok = bool(p) and subprocess.run([p, "--picture-in", self.path, to, "whole"], stdin=subprocess.DEVNULL, capture_output=True, timeout=60).returncode == 0
            except (OSError, subprocess.TimeoutExpired):
                ok = False
            if not ok or not os.path.isfile(to):
                raise Sorry("I can do that for JPEG and PNG photos. This one has to be saved as a JPEG first.")
            with open(to, "rb") as f:
                return self.jpeg(f.read())

    def work(self, changes):
        black = to_black(changes)
        if not all(c.get("clean") or c.get("black_out") for c in changes):
            raise Sorry("On a photo I can only black out words (black_out) and take out what the camera wrote into it (clean).")
        if black:
            told, self.raw = by_program(self.path, black)
            return in_black_told(told, black) + ["what the camera wrote into it is not in the copy"], {}
        d = self.raw
        if d.startswith(b"\xff\xd8"):
            out = self.jpeg(d)
        elif d.startswith(b"\x89PNG"):
            out, at = d[:8], 8
            while at + 8 <= len(d):
                n = int.from_bytes(d[at:at + 4], "big") + 12
                if d[at + 4:at + 8] not in (b"eXIf", b"tEXt", b"iTXt", b"zTXt", b"tIME"):
                    out += d[at:at + n]
                at += n
        else:   # HEIC, as phones make it: the app draws it anew as a JPEG
            out = self.drawn()
        if out == d:
            raise Sorry("The camera wrote nothing into it that I would have to take out.")
        self.raw = out
        return ["taken out: where and when it was taken, and with what camera"], {}

    @staticmethod
    def jpeg(d):
        out, at, turned = d[:2], 2, 1
        while at + 4 <= len(d) and d[at] == 0xFF:
            mark = d[at + 1]
            if mark == 0xFF:
                at += 1
                continue
            if mark == 0xD9:
                break
            n = 2 + int.from_bytes(d[at + 2:at + 4], "big")
            part = d[at:at + n]
            if mark == 0xE1 and part[4:10] == b"Exif\0\0":
                t = part[10:]
                end = "little" if t[:2] == b"II" else "big"
                num = lambda a, k: int.from_bytes(t[a:a + k], end)
                first = num(4, 4)
                for i in range(min(num(first, 2), 200)):
                    if num(first + 2 + 12 * i, 2) == 0x0112:
                        turned = num(first + 10 + 12 * i, 2)
            keep = not (0xE1 <= mark <= 0xEF or mark == 0xFE) or mark == 0xEE or mark == 0xE2 and part[4:15] == b"ICC_PROFILE"
            out += part if keep else b""
            at += n
            if mark == 0xDA:   # the picture itself, up to the next mark
                a = at
                while a + 1 < len(d) and not (d[a] == 0xFF and d[a + 1] != 0 and not 0xD0 <= d[a + 1] <= 0xD7):
                    a = d.find(b"\xff", a + 1)
                    if a < 0:
                        a = len(d)
                out += d[at:a]
                at = a
        out += b"\xff\xd9"   # and nothing behind it: phones put a second picture there, with the place in it
        if 2 <= turned <= 8:
            exif = b"Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0" + bytes([turned]) + b"\0\0\0\0\0\0"
            out = out[:2] + b"\xff\xe1" + (len(exif) + 2).to_bytes(2, "big") + exif + out[2:]
        return out

    def whole(self):
        return self.raw


class ChangeFileAgent(BasicAgent):
    def __init__(self):
        self.name = "ChangeFile"
        self.metadata = {
            "name": self.name,
            "description": (
                "Change a Word, Excel, PowerPoint or text file the person gave you, or one you made: correct it, fill in, add a line, a row or a column. A changed copy stands "
                "under your answer and keeps its looks; of a file of theirs the window asks them whether it shall take its place, and until that yes theirs stays as it was. So for 'update my list' "
                "this is the way: one press, no second file, and never ask them to swap or delete anything by hand. Read the file first (ReadFile) and take words and places as they stand "
                "there. Change only what they asked for. Say in a sentence or two what is different, not the whole text."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "file": {"type": "string", "description": "Its name."},
                    "changes": {
                        "type": "array",
                        "description": "All of them at once. Rows, columns and cells are named as you read them, also when an earlier change moves them.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "find": {"type": "string", "description": "Words as they stand there, enough to be the only ones; or a whole table row in Word and PowerPoint, a | b."},
                                "replace": {"type": "string", "description": "What stands there instead; empty takes them out."},
                                "everywhere": {"type": "boolean", "description": "Each place where it stands."},
                                "after": {"type": "string", "description": "Where something new goes: in Excel after this row (\"12\") or column (\"D\"), before the total; else after the line, or the table row, with these words. PowerPoint: \"slide 2\" for a whole new slide after it, \"slide 0\" for the front."},
                                "add": {"description": "What is new: in Excel, and for a row of a table in Word, a list of its cells from the first on. In Excel null takes on the formula of the row before; sums take the new one in by themselves. A new slide: a list, its title first, then its lines. Else the new lines as text.", "anyOf": [{"type": "string"}, {"type": "array", "items": {}}]},
                                "remove": {"type": "string", "description": "A row (\"12\") or column (\"D\") in Excel; else the line, or the table row (a | b), with these words; in PowerPoint also a whole \"slide 4\"."},
                                "cell": {"type": "string", "description": "Excel: B5"},
                                "to": {"description": "What the cell holds then: a number, words, a day as 2026-10-01, or a formula like =SUM(B2:B9).", "anyOf": [{"type": "string"}, {"type": "number"}]},
                                "sort": {"type": "string", "description": "Excel: the column to sort by (\"B\")."},
                                "rows": {"type": "string", "description": "With sort: which rows, without the heads and the total, like 2:9."},
                                "down": {"type": "boolean", "description": "With sort: the greatest or newest first."},
                                "sheet": {"type": "string", "description": "Excel, when there are several."},
                                "clean": {"type": "boolean", "description": "true, alone: a copy to send, without what goes along unseen (ReadFile names it): comments, struck-out and hidden words, hidden sheets and slides, speaker notes, who wrote it; in a photo the place and the time; in a PDF notes, words under a black bar and packed-in files too."},
                                "black_out": {"type": "array", "items": {"type": "string"}, "description": "Words that nobody who gets the copy may ever read (names, prices, numbers), each as it stands there: a black bar, and the words under it are really gone. Name every spelling. In a PDF, a scan, a photo, Word, PowerPoint and texts; Excel: words only, for a number set its cell to \u2588\u2588\u2588."},
                                "slide": {"type": "integer", "description": "PowerPoint: only on this slide."},
                                "move": {"type": "string", "description": "PowerPoint: \"slide 4\"; it goes to where `after` says."},
                            },
                        },
                    },
                    "in_place": {"type": "boolean", "description": "False only when they want another one beside theirs: a second version, a copy to send, one for somebody else. Else the window asks to put it in place of theirs."},
                },
                "required": ["file", "changes"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def ask(self, made, path):
        """The question in the window (src/filing.rs). None: nobody can be asked, so the copy stands by itself."""
        maker = counter()
        p = maker and maker.program()
        if not p:
            return None
        try:
            r = subprocess.run([p, "--file-away", json.dumps({"swap": [{"made": made, "file": path}]})], capture_output=True, timeout=30, stdin=subprocess.DEVNULL)
            v = json.loads(r.stdout.decode("utf-8", "replace") or "{}")
        except (OSError, subprocess.TimeoutExpired, ValueError):
            return None
        return v if r.returncode == 0 and v.get("asked") else None

    def perform(self, **kwargs):
        sorry = lambda words: json.dumps({"status": "error", "message": words, "note": "Nothing was changed."}, ensure_ascii=False)
        changes = kwargs.get("changes")
        try:
            changes = json.loads(changes) if isinstance(changes, str) else changes
        except ValueError:
            changes = None
        changes = [changes] if isinstance(changes, dict) else changes
        if not isinstance(changes, list) or not changes or not all(isinstance(c, dict) for c in changes):
            return sorry("Hand me the changes as a list.")
        changes = [{k: v for k, v in c.items() if v is not None or k == "to"} for c in changes]
        to_send = any(c.get("clean") or c.get("black_out") for c in changes)   # a copy for somebody else never takes the place of theirs
        name = os.path.basename(str(kwargs.get("file") or ""))
        path = files_here().get(name.lower())
        if not path:
            maker = counter()
            asks = let_me(maker and maker.program(), str(kwargs.get("file") or ""))
            if asks:
                return asks
            return sorry("I have no file called '%s'. Ask the person to drop it on the window." % name[:100])
        ending = os.path.splitext(path)[1].lower()
        try:
            if ending in (".docx", ".xlsx", ".pptx"):
                pack = Packed(path)
                kind = {".docx": Word, ".xlsx": Excel, ".pptx": PowerPoint}[ending](pack)
                black = to_black(changes)
                rest = [c for c in changes if not c.get("clean") and not c.get("black_out")] + in_black(black, still_there(pack, black))
                told, counted = kind.work(rest) if rest else ([], {})
                if black or len(rest) < len(changes):
                    try:
                        clean(kind, pack, told)
                    except Sorry:   # nothing goes along unseen: only the person's wish alone would then be nothing to do
                        if not rest:
                            raise
                open_ = getattr(kind, "open", [])
                data = pack.whole()
                left = still_there(Packed(io.BytesIO(data)), black) if black else {}
                missing = [w[:60] for w in black if not any(c.get("find") == w for c in rest)]
                if missing:
                    told.append("NOT found, so not blacked out: %s. Say so." % ", ".join("'%s'" % w for w in missing))
                if left:
                    told.append("NOT gone everywhere, say so: " + "; ".join("'%s' still stands in a part I did not reach (%s)" % (w[:60], ", ".join(n[:3])) for w, n in left.items()))
                signed = any(n.startswith("_xmlsignatures/") for n in pack.names)
            elif ending in (".jpg", ".jpeg", ".png", ".heic", ".heif"):
                photo = Photo(path)
                (told, counted), data, signed, open_ = photo.work(changes), photo.whole(), False, []
                path = path if ending in (".jpg", ".jpeg", ".png") and not (ending == ".png" and data[:2] == b"\xff\xd8") else os.path.splitext(path)[0] + ".jpg"
            elif ending == ".pdf":
                (told, counted), data, signed, open_ = pdf_clean(path, changes)
            elif ending in TEXTS:
                text = Text(path)
                black = to_black(changes)
                changes = [c for c in changes if not c.get("black_out")] + in_black(black, {w: 1 for w in black if whole(text.text, w)})
                (told, counted), data, signed, open_ = text.work(changes), text.whole(), False, []
            else:
                return sorry("I can change Word (.docx), Excel (.xlsx), PowerPoint (.pptx) and text files, and make a clean copy of a photo or a PDF. For this one, offer to write it anew with MakeFile.")
            to, f = place(path)
            with os.fdopen(f, "wb") as out:
                out.write(data)
        except Sorry as e:
            return sorry(str(e))
        except zipfile.BadZipFile:
            return sorry("I cannot open that file. It may be locked with a password.")
        except OSError as e:
            return sorry("I could not write the copy (%s)." % (e.strerror or type(e).__name__))
        except Exception as e:   # a file built in a way nobody thought of: say so, and leave no half copy
            return sorry("I could not change that file (%s). Offer to write it anew with MakeFile." % type(e).__name__)
        said = {"status": "success", "made": os.path.basename(to), "changed": told[:60], "note": "The copy stands under your answer. Their own file is as it was."}
        ask = kwargs.get("in_place") is not False and ending in (".docx", ".xlsx", ".pptx") + TEXTS and not to_send
        window = self.ask(os.path.basename(to), path) if ask else None
        if os.path.realpath(os.path.dirname(path)) == os.path.realpath(folder()):
            said["note"] = "It was a draft you made, so nothing is asked and nothing of theirs changes: the new one stands under your answer with its words and a button that saves it. Say only what is different."
        if window:
            said["window"], said["note"] = window, window["note"] if window.get("done") else "The window asks with a button whether this one shall take the place of theirs. Until then theirs is as it was; after it the old one is kept by you, and Put back brings it back. Say that in a few words."
        if counted:
            said["counts now"] = counted
        if open_:
            said["not counted"] = {"cells": open_[:20], "why": "Excel counts these when the file is opened. You do not know what they show now; do not guess."}
        if signed:
            said["signature"] = "The first file was signed; the copy is not. Say so."
        return json.dumps(said, ensure_ascii=False)
