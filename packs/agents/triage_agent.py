"""triage_agent.py: sorts an inbox or task list into now / today / later / skip, with the reason for each.

Input is plain: a JSON list of {"from", "subject", "body", "due"} items, or markdown list lines
("- Pay the invoice (due 2026-12-12)"). Rules are simple and shown, so you can see why. Standard library only.
"""
import datetime
import hashlib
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
    "name": "@openrappter/triage_agent",
    "version": "1.0.0",
    "display_name": "Triage",
    "description": "Sorts an inbox or task list into now, today, later and skip, and says why for each item.",
    "author": "OpenRappter",
    "category": "productivity",
    "tags": ["inbox", "tasks", "triage"],
    "requires_env": [],
    "example_call": "Triage my inbox.",
}

URGENT = re.compile(r"\b(urgent|asap|outage|down|blocked|blocking|emergency|today|tonight|eod)\b", re.I)
ASK = re.compile(r"\?|\b(please|can you|could you|review|approve|reply|send|sign|confirm|need)\b", re.I)
SKIP = re.compile(r"\b(newsletter|unsubscribe|digest|promo|sale|no action|fyi only|webinar)\b", re.I)
DUE = re.compile(r"\(?\bdue[: ]+(\d{4}-\d{2}-\d{2})\)?", re.I)


def parse(inbox):
    if isinstance(inbox, str):
        p = os.path.expanduser(inbox)
        if len(inbox) < 1024 and os.path.isfile(p):
            with open(p, encoding="utf-8") as f:
                inbox = f.read()
        try:
            inbox = json.loads(inbox)
        except ValueError:
            items = []
            for line in inbox.splitlines():
                m = re.match(r"^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$", line)
                if m:
                    d = DUE.search(m[1])
                    items.append({"subject": DUE.sub("", m[1]).strip(), "due": d[1] if d else ""})
            inbox = items
    out = []
    for it in inbox:
        it = {"subject": it} if isinstance(it, str) else dict(it)
        text = f"{it.get('from', '')}|{it.get('subject', '')}|{it.get('body', '')}"
        it.setdefault("id", hashlib.sha256(text.encode("utf-8")).hexdigest()[:8])
        out.append(it)
    return out


def bucket(item, today):
    text = f"{item.get('subject', '')} {item.get('body', '')}"
    due = item.get("due") or ""
    if due and due <= today:
        return "now", f"due {due}" + (" (overdue)" if due < today else "")
    if URGENT.search(text):
        return "now", f"says '{URGENT.search(text)[0].lower()}'"
    if SKIP.search(text):
        return "skip", f"looks like '{SKIP.search(text)[0].lower()}'"
    if due:
        days = (datetime.date.fromisoformat(due) - datetime.date.fromisoformat(today)).days
        return ("today" if days <= 1 else "later"), f"due in {days} day{'s' if days != 1 else ''}"
    if ASK.search(text):
        return "today", "asks you for something"
    return "later", "no ask and no date"


def triage(inbox, today=""):
    today = today or datetime.date.today().isoformat()
    buckets = {"now": [], "today": [], "later": [], "skip": []}
    for it in parse(inbox):
        b, why = bucket(it, today)
        buckets[b].append({"id": it["id"], "text": it.get("subject", ""), "from": it.get("from", ""), "due": it.get("due", ""), "why": why})
    return {"date": today, "buckets": buckets, "counts": {k: len(v) for k, v in buckets.items()}}


class TriageAgent(BasicAgent):
    def __init__(self):
        self.name = "Triage"
        self.metadata = {
            "name": self.name,
            "description": ("Sorts inbox or task items into now/today/later/skip with a reason each. 'inbox' is a file "
                            "path, JSON list of {from, subject, body, due}, or markdown list text. 'today' is YYYY-MM-DD."),
            "parameters": {"type": "object", "properties": {
                "inbox": {"type": "string"}, "today": {"type": "string"}},
                "required": ["inbox"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, inbox="", today="", home=None, **kwargs):
        try:
            result = triage(inbox, today)
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
