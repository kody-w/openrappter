"""researcher_agent.py: finds what your sources say about a question, and splits a draft answer into claims.

Sources are plain .md/.txt files in one folder; every passage comes back with file:line so it can be checked.
Standard library only.
"""
import glob
import json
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
    "name": "@openrappter/researcher_agent",
    "version": "1.0.0",
    "display_name": "Researcher",
    "description": "Finds passages in your source files about a question (with file:line) and splits a draft into claims.",
    "author": "OpenRappter",
    "category": "research",
    "tags": ["research", "sources"],
    "requires_env": [],
    "example_call": "What do my sources say about the launch date?",
}

STOP = set("a an the and or but if of to in on at for with from by is are was were be been it its this that these "
           "those i you we they he she my your our their do does did not no so as what when where who how why can "
           "could should would will just about into than then there here have has had also which".split())


def words(text):
    return [w for w in re.findall(r"[a-z0-9][a-z0-9.'_-]*[a-z0-9]|[a-z0-9]", text.lower()) if w not in STOP]


# notes and documents, and code: a question about a project ('where is average?') is answered from its source
READ_EXT = (".md", ".markdown", ".txt", ".py", ".js", ".ts", ".rs", ".go", ".java", ".rb", ".sh", ".c", ".h", ".cpp",
            ".cs", ".swift", ".kt", ".toml", ".yaml", ".yml")


def csv_rows(f):
    """Each spreadsheet row as a sentence with its column names: 'sku single origin huila, price per lb usd 13.25'."""
    import csv
    with open(f, encoding="utf-8-sig", errors="replace", newline="") as fh:
        rows = list(csv.reader(fh))
    head = [re.sub(r"_+", " ", h).strip() for h in (rows[0] if rows else [])]
    for i, row in enumerate(rows[1:], 2):
        cells = [f"{h} {re.sub(r'(?<=[A-Za-z])-(?=[A-Za-z])', ' ', v.strip())}" for h, v in zip(head, row) if v.strip()]
        if cells:
            yield i, ", ".join(cells)


def source_lines(folder):
    folder = os.path.expanduser(folder)
    for f in sorted(f for ext in READ_EXT + (".csv",) for f in glob.glob(os.path.join(folder, "**", "*" + ext), recursive=True)):
        if f.endswith(".csv"):
            for i, s in csv_rows(f):
                yield os.path.relpath(f, folder), i, s
            continue
        with open(f, encoding="utf-8", errors="replace") as fh:
            for i, line in enumerate(fh, 1):
                s = line.strip().lstrip("#-*> ").strip()
                if len(words(s)) >= 3:
                    yield os.path.relpath(f, folder), i, s


def split_claims(text):
    """One claim per sentence. A bullet or numbered line is its own claim even without a full stop; headings,
    questions, footnote marks like [3] and very short lines are not claims."""
    blocks, cur = [], []
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("|"):  # a markdown table: one claim per row, from its first real cell
            cells = [c.strip() for c in s.strip("|").split("|")]
            if not cells or set("".join(cells)) <= set("-: ") or cells[0].lower() in ("claim", "claims", "#", ""):
                cells = cells[1:] if cells and cells[0] in ("#",) or (cells and cells[0].isdigit()) else []
            text_cell = next((c for c in cells if len(words(c)) >= 2 and c.upper() not in ("VERIFIED", "UNVERIFIED")), "")
            blocks.append(" ".join(cur)); cur = []
            if text_cell and text_cell.lower() not in ("claim", "claims"):
                blocks.append(text_cell)
            continue
        if not s or s.startswith("#"):
            blocks.append(" ".join(cur)); cur = []
        elif re.match(r"^(?:[-*+]|\d+[.)])\s+", s):
            blocks.append(" ".join(cur)); cur = []
            blocks.append(re.sub(r"^(?:[-*+]|\d+[.)])\s+", "", s))
        else:
            cur.append(s.lstrip("> ").strip())
    blocks.append(" ".join(cur))
    out = []
    for b in blocks:
        b = re.sub(r"\[\d+\]", "", b)
        for p in re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"'])", b):
            p = p.strip()
            if len(words(p)) >= 2 and not p.endswith("?"):
                out.append(p)
    return out


def _norm(w):
    w = re.sub(r"'s$", "", w.strip("'.-"))
    for suf in ("ences", "ence", "ing", "ers", "er", "ed", "es", "s"):
        if len(w) > len(suf) + 3 and w.endswith(suf):
            return w[:-len(suf)]
    return w


ASK_STOP = STOP | set("tell know say says said write written use using should need want like make get".split())


def collect(question, sources, limit=6):
    """A question with several parts ('did X, did Y, and was Z?') gets the best passages for each part."""
    parts = [p for p in re.split(r",|;|\?|\band\b|\balso\b", question, flags=re.I) if len(words(p)) >= 2]
    if len(parts) < 2:
        return _collect(question, sources, limit)
    out, seen = [], set()
    for part in parts:
        for h in _collect(part, sources, 2):
            if h["cite"] not in seen:
                seen.add(h["cite"])
                out.append(h)
    for h in _collect(question, sources, limit):
        if h["cite"] not in seen and len(out) < limit:
            seen.add(h["cite"])
            out.append(h)
    return out[:max(limit, len(parts) * 2)]


def _collect(question, sources, limit=6):
    """Passages that answer a question asked in plain words: possessives and word forms match ('Acme's preferences'
    meets 'Acme prefers'), and rare words count more than common ones, so the note about Acme beats 80 other
    notes that only share 'prefer'."""
    import math
    q = {_norm(w) for w in words(question) if w not in ASK_STOP}
    q.discard("")
    lines = [(path, line, text, {_norm(w) for w in words(text)}) for path, line, text in source_lines(sources)]
    df = {}
    for *_, ws in lines:
        for w in ws & q:
            df[w] = df.get(w, 0) + 1
    n = len(lines) or 1
    idf = {w: math.log((n + 1) / (df.get(w, 0) + 1)) + 1 for w in q}
    hits = []
    for path, line, text, ws in lines:
        score = sum(idf[w] for w in q & ws)
        if score:
            hits.append({"cite": f"{path}:{line}", "text": text, "score": round(score, 3)})
    hits.sort(key=lambda h: -h["score"])
    if hits:
        hits = [h for h in hits if h["score"] >= hits[0]["score"] * 0.5]
    return hits[:limit]


class ResearcherAgent(BasicAgent):
    def __init__(self):
        self.name = "Researcher"
        self.metadata = {
            "name": self.name,
            "description": ("action=collect returns passages from the source folder about a question, each with "
                            "file:line; action=claims splits a draft answer into separate claims for the Fact Checker."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["collect", "claims"]},
                "question": {"type": "string"}, "sources": {"type": "string", "description": "Folder of .md/.txt."},
                "draft": {"type": "string"}},
                "required": ["action"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="collect", question="", sources="", draft="", home=None, **kwargs):
        try:
            if action != "claims" and not (sources and os.path.isdir(os.path.expanduser(sources))):
                raise ValueError(f"no sources folder {sources!r}")
            if action == "claims":
                result = {"claims": split_claims(draft)}
            else:
                result = {"question": question, "passages": collect(question, sources)}
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
