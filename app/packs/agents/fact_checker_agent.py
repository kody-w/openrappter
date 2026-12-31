"""fact_checker_agent.py: checks each claim against your sources. It cites the line that supports a claim, or flags it.

A claim is "verified" only when one source line shares most of its key words AND contains every number in the
claim. A line that matches the words but has a different number is a "contradicted" flag. Standard library only.
"""
import glob
import json
import math
import os
import re

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/fact_checker_agent",
    "version": "1.0.0",
    "display_name": "Fact Checker",
    "description": "Checks each claim against your source files: cites the supporting line, or flags it as unsupported or contradicted.",
    "author": "OpenRappter",
    "category": "research",
    "tags": ["research", "verify", "citations"],
    "requires_env": [],
    "example_call": "Fact-check this paragraph against my notes folder.",
}

STOP = set("a an the and or but if of to in on at for with from by is are was were be been it its this that these "
           "those i you we they he she my your our their do does did not no so as what when where who how why can "
           "could should would will just about into than then there here have has had also which under below over above "
           "least most less more fewer exceeds exceeded".split())
NUM = re.compile(r"\d+(?:[.,]\d+)*%?")
VERIFY_AT = 0.6
CITE = re.compile(r"[\[(]\s*[^\[\]()\s]+\.(?:md|txt)(?::\d+(?:\s*[-\u2013,]\s*\d+)*)?\s*[\])]")


_ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
_TENS = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90}
_WORDNUM = re.compile(r"\b(" + "|".join(list(_TENS) + _ONES[:1:-1]) + r")(?:[- ](" + "|".join(_ONES[1:10]) + r"))?\b", re.I)


SAME = {"hit": "reach", "reached": "reach", "reaches": "reach", "achieved": "reach", "topped": "reach", "grew": "grow",
        "rose": "grow", "risen": "grow", "increased": "grow", "climbed": "grow", "grown": "grow", "fell": "drop",
        "dropped": "drop", "declined": "drop", "decreased": "drop", "shrank": "drop", "served": "serve",
        "handled": "handle", "processed": "handle", "up": "grow", "riders": "ridership", "rider": "ridership",
        "rides": "ridership", "ride": "ridership", "trips": "ridership", "trip": "ridership", "journeys": "ridership",
        "surge": "grow", "growth": "grow", "jump": "grow", "jumped": "grow", "began": "begin", "begins": "begin",
        "started": "begin", "starts": "begin", "start": "begin", "starting": "begin"}


def spell_numbers(text):
    """'twenty minutes' -> '20 minutes', 'forty-two' -> '42', so prose and digits compare by meaning.
    'one' and 'zero' stay words: 'no one' and 'one of them' are not quantities."""
    def sub(m):
        a, b = m.group(1).lower(), (m.group(2) or "").lower()
        n = _TENS.get(a, _ONES.index(a) if a in _ONES else 0)
        if b and a in _TENS:
            return str(n + _ONES.index(b))
        return str(n) + (" " + m.group(2) if b else "")
    text = re.sub(r"\bQ[1-4]\b", "quarter", text)
    text = re.sub(r"\b(?:FY|CY)\s?'?(\d{4})\b", r"\1", text, flags=re.I)
    text = re.sub(r"\b(?:FY|CY)\s?'?(\d{2})\b", r"20\1", text, flags=re.I)
    return _WORDNUM.sub(sub, text)


def strip_cites(text):
    return CITE.sub(" ", text)


def _stem(w):
    for suf in ("ies", "es", "s"):
        if len(w) > len(suf) + 2 and w.endswith(suf) and not w.endswith("ss"):
            return w[: -len(suf)] + ("y" if suf == "ies" else "")
    return w


def words(text):
    text = spell_numbers(text)
    out = set()
    for w in re.findall(r"[a-z0-9][a-z0-9.'_-]*[a-z0-9]|[a-z0-9]", text.lower()):
        w = re.sub(r"'s$", "", w.rstrip("."))
        if w not in STOP:
            out.add(SAME.get(w) or _stem(w))
    return out


def numbers(text):
    return {n.replace(",", "") for n in NUM.findall(spell_numbers(text))}


def csv_rows(f):
    """A spreadsheet row read as a sentence: 'sku single origin huila, price per lb usd 13.25, moq lbs 25, ...', so a
    claim about the Huila price meets its own row. The row's line number is its line in the file."""
    import csv
    with open(f, encoding="utf-8-sig", errors="replace", newline="") as fh:
        rows = list(csv.reader(fh))
    if len(rows) < 2:
        return
    head = [re.sub(r"[_]+", " ", h).strip() for h in rows[0]]
    for i, row in enumerate(rows[1:], 2):
        cells = [f"{h} {re.sub(r'(?<=[A-Za-z])-(?=[A-Za-z])', ' ', v.strip())}" for h, v in zip(head, row) if v.strip()]
        if cells:
            yield i, ", ".join(cells)


def lines(folder):
    folder = os.path.expanduser(folder)
    for f in sorted(f for ext in ("md", "txt", "csv") for f in glob.glob(os.path.join(folder, "**", "*." + ext), recursive=True)):
        rel = os.path.relpath(f, folder)
        if f.endswith(".csv"):
            for i, s in csv_rows(f):
                yield f"{rel}:{i}", s
            continue
        with open(f, encoding="utf-8", errors="replace") as fh:
            for i, line in enumerate(fh, 1):
                s = line.strip().lstrip("#-*> ").strip()
                if s:
                    yield f"{rel}:{i}", s


# "...approved a $2.41B budget for FY2025 while facing a $38M backlog": two facts, two verdicts.
CLAUSE = re.compile(r",?\s+(?:while|whereas|but|and (?:noted|said|added|announced|reported) that)\s+|;\s+|,\s+or\s+|,?\s+and\s+(?=[a-z])", re.I)


def clauses(claim):
    """A claim with several numbers in separate clauses is checked clause by clause; a part without a number stays
    with its neighbour. One clause (or none with a number) -> the claim as it is."""
    bare = strip_cites(claim)
    parts = [x.strip(" ,.") for x in CLAUSE.split(bare) if x and x.strip(" ,.")]
    out = []
    for x in parts:
        if out and (not numbers(x) or len(words(x)) < 3):
            out[-1] += " " + x
        elif not numbers(x) and not out:
            out.append(x)
        else:
            if out and not numbers(out[-1]):
                out[-1] += " " + x
            else:
                out.append(x)
    return out if len(out) > 1 and all(numbers(x) for x in out) else [claim]


QTY = re.compile(r"(?<![\w.])(\d+(?:,\d{3})*(?:\.\d+)?)\s*(%|percent\b|k\b|thousand\b|mn\b|m\b|million\b|bn\b|b\b|billion\b)?", re.I)
SCALE = {"k": 3, "thousand": 3, "m": 6, "mn": 6, "million": 6, "b": 9, "bn": 9, "billion": 9}


def quantities(text):
    """Each number with its scale (1.2M = 1,200,000; 1.21 million = 1,210,000) and how precisely it was written."""
    from decimal import Decimal
    out = []
    for m in QTY.finditer(text):
        raw, unit = m.group(1).replace(",", ""), (m.group(2) or "").lower()
        pct = unit in ("%", "percent")
        exp = SCALE.get(unit, 0)
        decimals = len(raw.split(".")[1]) if "." in raw else 0
        out.append((Decimal(raw).scaleb(exp), Decimal(1).scaleb(exp - decimals), pct))
    return out


BOUND = re.compile(r"\b(under|below|less than|fewer than|at most|no more than|up to|over|above|more than|at least|"
                   r"no less than|exceeds?|exceeded)\s+(?=[$€£]?\d)", re.I)
LOWER = ("under", "below", "less than", "fewer than", "at most", "no more than", "up to")


def bounds(text):
    """Each number in the claim with how it's meant: 'under 2%' -> ('<', 2), 'at least 50' -> ('>=', 50), else '='."""
    text = spell_numbers(text)
    marks = {m.end(): m.group(1).lower() for m in BOUND.finditer(text)}
    out = []
    for m in QTY.finditer(text):
        q = quantities(m.group(0))
        if not q:
            continue
        word = marks.get(m.start()) or marks.get(m.start() - 1)
        op = "=" if not word else ("<=" if word in ("at most", "no more than", "up to") else "<" if word in LOWER else
                                   ">=" if word in ("at least", "no less than") else ">")
        out.append((op, *q[0]))
    return out


def same_numbers(claim_text, source_text):
    """Every number in the claim is in the source, read by meaning: 1.2M matches 1.21 million (said to one decimal),
    and 'under 2%' holds when the source says 1.6%."""
    src = quantities(spell_numbers(source_text))
    for op, v, step, pct in bounds(claim_text):
        same_kind = [s for s, _, p in src if p == pct]
        if op == "=":
            ok = any(abs(v - s) <= step / 2 for s in same_kind)
        else:
            ok = any({"<": s < v, "<=": s <= v, ">": s > v, ">=": s >= v}[op] for s in same_kind)
        if not ok:
            return False
    return True


def check_claim(claim, src, idf=None, titles=None):
    """Words are weighted by how rare they are in your sources, so a claim that shares only common words with a line
    ('mascot won the award') isn't verified by it; a word no source uses weighs the most."""
    bare = strip_cites(claim)
    cw, cn = {w for w in words(bare) - numbers(bare) if not w[0].isdigit()}, numbers(bare)
    idf = idf or {}
    top = max(idf.values(), default=1.0)
    weight = {w: idf.get(w, top) for w in cw}
    total = sum(weight.values()) or 1

    def score(text):
        return sum(weight[w] for w in cw & words(text)) / total
    scored = [(score(t), c, t) for c, t in src]
    best = max(scored, key=lambda m: m[0], default=None)
    if not best or best[0] < VERIFY_AT:
        by_number = number_match(bare, cw, src, idf, titles)
        if by_number:
            return {**by_number, "claim": claim}
        return {"claim": claim, "status": "unsupported", "why": "no source line says this",
                "closest": best and {"cite": best[1], "text": best[2]}}
    # among lines that match the words, prefer one that also has every number
    matching = [m for m in scored if m[0] >= VERIFY_AT]
    titles = titles or {}
    with_title = lambda cite, text: text + " " + titles.get(cite.rsplit(":", 1)[0], "")
    # 'Draft press release erroneously cited 14.2%; verified figure is 6.4%': a source calling the claim's number
    # wrong contradicts it, even though the number appears there.
    for o, cite, text in sorted(matching, key=lambda m: -m[0]):
        if WRONG.search(text) and cn & numbers(text):
            right = sorted(numbers(text) - cn)
            return {"claim": claim, "status": "contradicted", "cite": cite, "source": text,
                    "why": f"{cite} says {', '.join(sorted(cn & numbers(text)))} is wrong" + (f"; it gives {', '.join(right)}" if right else "")}
    for o, cite, text in sorted(matching, key=lambda m: -m[0]):
        if same_numbers(bare, with_title(cite, text)):
            return {"claim": claim, "status": "verified", "cite": cite, "source": text}
    o, cite, text = max(matching, key=lambda m: m[0])
    return {"claim": claim, "status": "contradicted", "cite": cite, "source": text, "why": differ(cite, bare, text)}


WRONG = re.compile(r"\b(?:erroneous(?:ly)?|incorrect(?:ly)?|wrong(?:ly)?|mistaken(?:ly)?|inaccurate(?:ly)?|misstated|in error)\b", re.I)


def differ(cite, bare, text):
    """'ttc.md:4 says 2026, not 2024': only the source's numbers of the same kind as the ones that disagree."""
    missing = sorted(numbers(bare) - numbers(text))
    kinds = {_kind(*q) for q in quantities(spell_numbers(" ".join(missing)))} if missing else set()
    says = sorted(n for n in numbers(text) - numbers(bare) if not kinds or {_kind(*q) for q in quantities(n)} & kinds)
    return f"{cite} says {', '.join(says) or 'no number'}, not {', '.join(missing)}"


def _kind(v, step, pct):
    if pct:
        return "pct"
    if step == 1 and 1900 <= v <= 2100:
        return "year"
    return "big" if v >= 1000 else "num"


def number_match(bare, cw, src, idf, titles=None):
    """For a short claim worded unlike its source ('Transit ridership hit 1.2M daily' vs 'Average weekday ridership:
    1.21 million'): a line that shares two rare words (ones few lines use) and states the same kind of number decides it
    by the numbers. Every number agrees -> verified; a same-kind number differs -> contradicted."""
    claim_q = quantities(spell_numbers(bare))
    if not claim_q or not any(_kind(*q) != "year" for q in claim_q):
        return None
    n = len(src) or 1
    fname = lambda c: words(re.sub(r"[._-]", " ", c.split(":")[0]))
    in_names = set().union(*(fname(c) for c, _ in src)) if src else set()
    rare = {w for w in cw if (w in idf and idf[w] >= math.log((n + 1) / (max(2, n // 20) + 1)) + 1) or w in in_names}
    best = None
    for cite, text in src:
        shared = rare & (words(text) | fname(cite))
        if len(shared) < 2:  # one shared word ('project') is not enough to call it the same fact
            continue
        line_q = quantities(spell_numbers(text))
        kinds = {_kind(*q) for q in line_q}
        if not any(_kind(*q) in kinds and _kind(*q) != "year" for q in claim_q):
            continue
        score = sum(idf.get(w, 1.0) for w in shared)
        if best is None or score > best[0]:
            best = (score, cite, text)
    if not best:
        return None
    _, cite, text = best
    bad = numbers(bare) & numbers(text)
    if WRONG.search(text) and bad:
        right = sorted(numbers(text) - numbers(bare))
        return {"claim": None, "status": "contradicted", "cite": cite, "source": text,
                "why": f"{cite} says {', '.join(sorted(bad))} is wrong" + (f"; it gives {', '.join(right)}" if right else "")}
    if same_numbers(bare, text + " " + (titles or {}).get(cite.rsplit(":", 1)[0], "")):
        return {"claim": None, "status": "verified", "cite": cite, "source": text}
    return {"claim": None, "status": "contradicted", "cite": cite, "source": text, "why": differ(cite, bare, text)}


def idf_of(src):
    import math
    df = {}
    for _, t in src:
        for w in words(t):
            df[w] = df.get(w, 0) + 1
    n = len(src) or 1
    return {w: math.log((n + 1) / (d + 1)) + 1 for w, d in df.items()} | {"": math.log(n + 1) + 1}


def check(claims, sources):
    src = list(lines(sources))
    idf = idf_of(src)
    # a file's title ('Operating Budget FY2025') dates every line under it
    titles = {}
    for c, t in src:
        titles.setdefault(c.rsplit(":", 1)[0], t)
    results = []
    for c in claims:
        for part in clauses(c):
            r = check_claim(part, src, idf, titles)
            if part != c:
                r["of"] = c
            results.append(r)
    tally = {s: sum(r["status"] == s for r in results) for s in ("verified", "contradicted", "unsupported")}
    return {"results": results, "tally": tally}


class FactCheckerAgent(BasicAgent):
    def __init__(self):
        self.name = "FactChecker"
        self.metadata = {
            "name": self.name,
            "description": ("Checks claims against a folder of .md/.txt sources. Returns per claim: verified (with "
                            "file:line), contradicted (a source gives a different number) or unsupported. Never "
                            "verifies a claim without a citation."),
            "parameters": {"type": "object", "properties": {
                "claims": {"type": "array", "items": {"type": "string"}},
                "draft": {"type": "string", "description": "Text to split into claims, instead of 'claims'."},
                "sources": {"type": "string"}},
                "required": ["sources"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, claims=None, draft="", sources="", home=None, **kwargs):
        try:
            if not (sources and os.path.isdir(os.path.expanduser(sources))):
                raise ValueError(f"no sources folder {sources!r}")
            if not claims and draft:
                claims = [p.strip() for p in re.split(r"(?<=[.!])\s+", draft) if len(words(strip_cites(p))) >= 3]
            result = check(list(claims or []), sources)
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
