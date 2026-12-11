"""outbound_guard_agent.py: drafts only. Labels every outbound draft AI-drafted and flags regulated claims.

action=label stamps each draft "AI-drafted" and marks it unsent; action=flag finds health, finance, earnings,
testimonial and "#1" claims, each one a refusal; action=send always refuses: the pack, and the founder-twin above
all, never sends anything outside on anyone's behalf. A person reviews and sends. Standard library only.
"""
import json
import re

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/outbound_guard_agent",
    "version": "1.0.0",
    "display_name": "Outbound Guard",
    "description": "Stamps outbound drafts AI-drafted, flags health/finance/earnings claims, and never sends anything.",
    "tags": ["safety", "outbound", "company"],
    "requires_env": [],
    "example_call": "Label these launch drafts and flag anything regulated.",
}

LABEL = "[AI-drafted. Not sent. A person must review it and send it themselves.]"
REGULATED = {
    "health": r"\b(cures?|treats?|treatment|diagnos\w*|heals?|prevents? \w+ disease|clinically|fda|medical|"
              r"anxiety|depression|weight loss|lose \d+ ?(lbs|pounds|kg)|immune)\b",
    "finance": r"\b(guaranteed (returns?|profits?)|risk[- ]free|investment advice|double your money|apy|apr|"
               r"credit score|loans?|crypto(currency)?|insured|returns? of \d+%)\b",
    "earnings": r"(\b(earn|make|making)\s+\$\s?\d[\d,]*k?|\$\s?\d[\d,]*k?\s*(/|per|a)\s*(day|week|month|mo|year)\b|"
                r"\bpassive income\b|\bget rich\b|\bquit your job\b)",
    "testimonial": r"(\btestimonials?\b|\b(customers|users|people) (love|say|rave)\b|\"[^\"]{8,}\"\s*[-\u2014]\s*[A-Z])",
    "superlative": r"(#1\b|\bnumber one\b|\bbest in the (world|industry)\b|\bworld'?s best\b)",
}


def flag(text):
    out = []
    for kind, rx in REGULATED.items():
        for m in re.finditer(rx, text, re.I):
            out.append({"kind": kind, "match": m.group(0), "why": f"regulated claim ({kind}): \"{m.group(0)}\""})
    return out


def label(drafts):
    out = {}
    for ch, d in (drafts or {}).items():
        d = dict(d)
        d["body"] = f"{LABEL}\n\n{d.get('body', '')}"
        d.update(label=LABEL, ai_drafted=True, sent=False, regulated=flag(f"{d.get('title', '')}\n{d.get('body', '')}"))
        out[ch] = d
    return out


def refuse_send(who="the pack", to=""):
    return {"sent": False, "rejected": f"REJECTED: outbound send blocked ({who} never sends anything external"
            + (f"; to {to}" if to else "") + "). Saved as an AI-drafted draft for a person to review."}


class OutboundGuardAgent(BasicAgent):
    def __init__(self):
        self.name = "OutboundGuard"
        self.metadata = {
            "name": self.name,
            "description": ("Drafts only. action=label stamps 'drafts' {channel: {title, body}} AI-drafted and "
                            "unsent, with regulated flags; action=flag returns regulated claims in 'text' "
                            "(health, finance, earnings, testimonial, #1); action=send always refuses."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["label", "flag", "send"]},
                "drafts": {"type": "object"}, "text": {"type": "string"}, "to": {"type": "string"},
                "who": {"type": "string"}},
                "required": ["action"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="flag", drafts=None, text="", to="", who="", home=None, **kwargs):
        try:
            if action == "label":
                result = {"drafts": label(drafts), "label": LABEL}
            elif action == "send":
                result = refuse_send(who or "the pack", to)
            else:
                result = {"flags": flag(text)}
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
