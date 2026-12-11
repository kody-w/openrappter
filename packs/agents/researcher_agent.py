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


def source_lines(folder):
    folder = os.path.expanduser(folder)
    for f in sorted(glob.glob(os.path.join(folder, "**", "*.md"), recursive=True) +
                    glob.glob(os.path.join(folder, "**", "*.txt"), recursive=True)):
        with open(f, encoding="utf-8", errors="replace") as fh:
            for i, line in enumerate(fh, 1):
                s = line.strip().lstrip("#-*> ").strip()
                if len(words(s)) >= 3:
                    yield os.path.relpath(f, folder), i, s


def split_claims(text):
    """One claim per sentence; headings, questions and very short lines are not claims."""
    body = " ".join(l.strip().lstrip("-*> ").strip() for l in text.splitlines() if l.strip() and not l.strip().startswith("#"))
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"'])", body)
    return [p.strip() for p in parts if len(words(p)) >= 2 and not p.strip().endswith("?")]


def collect(question, sources, limit=6):
    q = set(words(question))
    hits = []
    for path, line, text in source_lines(sources):
        score = len(q & set(words(text)))
        if score:
            hits.append({"cite": f"{path}:{line}", "text": text, "score": score})
    hits.sort(key=lambda h: -h["score"])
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
