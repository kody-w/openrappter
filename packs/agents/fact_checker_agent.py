"""fact_checker_agent.py: checks each claim against your sources. It cites the line that supports a claim, or flags it.

A claim is "verified" only when one source line shares most of its key words AND contains every number in the
claim. A line that matches the words but has a different number is a "contradicted" flag. Standard library only.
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
           "could should would will just about into than then there here have has had also which".split())
NUM = re.compile(r"\d+(?:[.,]\d+)*%?")
VERIFY_AT = 0.6
CITE = re.compile(r"[\[(]\s*[^\[\]()\s]+\.(?:md|txt)(?::\d+(?:\s*[-\u2013,]\s*\d+)*)?\s*[\])]")


def strip_cites(text):
    return CITE.sub(" ", text)


def words(text):
    return {w.rstrip(".") for w in re.findall(r"[a-z0-9][a-z0-9.'_-]*[a-z0-9]|[a-z0-9]", text.lower()) if w not in STOP}


def numbers(text):
    return {n.replace(",", "") for n in NUM.findall(text)}


def lines(folder):
    folder = os.path.expanduser(folder)
    for f in sorted(glob.glob(os.path.join(folder, "**", "*.md"), recursive=True) +
                    glob.glob(os.path.join(folder, "**", "*.txt"), recursive=True)):
        with open(f, encoding="utf-8", errors="replace") as fh:
            for i, line in enumerate(fh, 1):
                s = line.strip().lstrip("#-*> ").strip()
                if s:
                    yield f"{os.path.relpath(f, folder)}:{i}", s


def check_claim(claim, src):
    bare = strip_cites(claim)
    cw, cn = words(bare) - numbers(bare), numbers(bare)
    best = None
    for cite, text in src:
        overlap = len(cw & words(text)) / (len(cw) or 1)
        if best is None or overlap > best[0]:
            best = (overlap, cite, text)
    if not best or best[0] < VERIFY_AT:
        return {"claim": claim, "status": "unsupported", "why": "no source line says this",
                "closest": best and {"cite": best[1], "text": best[2]}}
    # among lines that match the words, prefer one that also has every number
    matching = [(o, c, t) for o, c, t in ((len(cw & words(t)) / (len(cw) or 1), c, t) for c, t in src) if o >= VERIFY_AT]
    for o, cite, text in sorted(matching, key=lambda m: -m[0]):
        if cn <= numbers(text):
            return {"claim": claim, "status": "verified", "cite": cite, "source": text}
    o, cite, text = max(matching, key=lambda m: m[0])
    missing, says = sorted(cn - numbers(text)), sorted(numbers(text) - cn)
    return {"claim": claim, "status": "contradicted", "cite": cite, "source": text,
            "why": f"{cite} says {', '.join(says) or 'no number'}, not {', '.join(missing)}"}


def check(claims, sources):
    src = list(lines(sources))
    results = [check_claim(c, src) for c in claims]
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
