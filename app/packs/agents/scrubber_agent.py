"""scrubber_agent.py: the content checker. Removes secrets and private data before anything leaves the computer,
and labels every export as AI-generated.

action=scrub cleans a script (every line's text and every name) and reports what it replaced. action=scan reads
finished export files and fails if anything private is still there or the AI-generated label is missing; an
export that fails must not be shared. Standard library only.
"""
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
    "name": "@openrappter/scrubber_agent",
    "version": "1.0.0",
    "display_name": "Scrubber",
    "description": "Removes secrets and private data from content before export and labels it AI-generated.",
    "author": "OpenRappter",
    "category": "content",
    "tags": ["content", "privacy", "safety"],
    "requires_env": [],
    "example_call": "Scrub this script before I share it.",
}

LABEL = "AI-generated"
RULES = [
    ("private key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)"), "[key removed]"),
    ("token", re.compile(r"\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b"), "[token removed]"),
    ("secret assignment", re.compile(r"(?i)\b(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S+"), r"\1=[removed]"),
    ("email", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b"), "[email removed]"),
    ("home path", re.compile(r"(/Users/|/home/|C:\\\\Users\\\\)[^/\\\s]+"), r"~"),
    ("id", re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b"), "[id]"),
    ("phone", re.compile(r"(?<!\d)(\+?\d{1,2}[ .-]?)?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?!\d)"), "[phone removed]"),
    ("ip address", re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b"), "[ip removed]"),
]


def scrub_text(text, extra=()):
    found = []
    for name, rx, repl in RULES:
        text, n = rx.subn(repl, text)
        if n:
            found.append({"what": name, "count": n})
    for word in extra:
        if word and word in text:
            found.append({"what": "your private word", "count": text.count(word)})
            text = text.replace(word, "[removed]")
    return text, found


def _scrub_all(value, extra, found):
    if isinstance(value, str):
        text, f = scrub_text(value, extra)
        found += f
        return text
    if isinstance(value, dict):
        return {k: _scrub_all(v, extra, found) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_scrub_all(v, extra, found) for v in value]
    return value


def scrub(script, extra=()):
    """Scrub every string field (title, lines, cast, anything else) so nothing exported escapes."""
    found = []
    clean = _scrub_all(dict(script), extra, found)
    clean["label"] = LABEL
    total = {}
    for f in found:
        total[f["what"]] = total.get(f["what"], 0) + f["count"]
    return {"script": clean, "removed": total}


def scan(paths, extra=()):
    problems = []
    for p in paths:
        with open(p, encoding="utf-8", errors="replace") as f:
            text = f.read()
        _, found = scrub_text(text, extra)
        if found:
            problems.append({"file": os.path.basename(p), "found": found})
        if LABEL not in text:
            problems.append({"file": os.path.basename(p), "found": [{"what": "missing AI-generated label", "count": 1}]})
    return {"ok": not problems, "problems": problems, "checked": len(paths)}


class ScrubberAgent(BasicAgent):
    def __init__(self):
        self.name = "Scrubber"
        self.metadata = {
            "name": self.name,
            "description": ("action=scrub removes secrets, emails, home paths, ids, phone numbers and your own "
                            "private words from a script and labels it AI-generated; action=scan checks finished "
                            "export files and fails if anything private or the label is missing."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["scrub", "scan"]},
                "script": {"type": "object"}, "paths": {"type": "array", "items": {"type": "string"}},
                "private_words": {"type": "array", "items": {"type": "string"}}},
                "required": ["action"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="scrub", script=None, paths=None, private_words=None, home=None, **kwargs):
        try:
            if isinstance(script, str):
                script = json.loads(script)
            extra = tuple(private_words or ())
            result = scan(paths or [], extra) if action == "scan" else scrub(script or {}, extra)
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
