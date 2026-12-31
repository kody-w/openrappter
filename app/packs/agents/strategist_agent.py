"""strategist_agent.py: reads a project's README and turns it into a phased launch plan with gates and risks.

Every gate is something you can check in your own files (an install section, a license, a demo, tests...).
A gate that fails becomes a risk with the fix next to it. Standard library only.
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
    "name": "@openrappter/strategist_agent",
    "version": "1.0.0",
    "display_name": "Strategist",
    "description": "Turns your README into a phased launch plan: phases, gates you can check, and risks with fixes.",
    "author": "OpenRappter",
    "category": "marketing",
    "tags": ["launch", "planning", "marketing"],
    "requires_env": [],
    "example_call": "Plan a launch for my project from its README.",
}

GATES = [
    ("install", r"^#+\s*(install|installation|getting started|quick ?start|setup)\b", "an install / quick start section",
     "Add a 3-line quick start; launch readers leave if the first command fails."),
    ("license", r"^#+\s*licen[cs]e\b|\b(MIT|Apache|GPL|BSD|MPL)\b", "a license",
     "State a license; many people cannot try a project without one."),
    ("demo", r"!\[[^\]]*\]\([^)]+\)|\b(demo|screenshot|gif|video)\b", "a demo, screenshot or video",
     "Add one screenshot or short clip at the top; it is the first thing people look for."),
    ("tests", r"\b(tests?|ci|build status|coverage)\b", "a sign it is tested (tests or CI)",
     "Mention how it is tested; launch comments ask about reliability."),
    ("contact", r"\b(issues?|discussions?|contributing|feedback|discord|forum)\b", "a place for feedback",
     "Say where feedback goes (issues or discussions) so launch-day comments have a home."),
]
# A shop, bakery, class or local service is launched to neighbours and customers, not to Hacker News: it is
# ready when people can see what it costs, how to order and where and when to get it.
LOCAL_GATES = [
    ("price", r"\b(price|prices|pricing|cost|costs|\$|€|£|per (cake|order|hour|session|class))\b|[$€£]\s?\d", "prices",
     "List what it costs; people won't ask, they just won't order."),
    ("order", r"\b(order|pre-?order|book|booking|reserve|sign up|call us|message us)\b", "how to order or book",
     "Say exactly how to order: a link, a phone number or 'reply to this post'."),
    ("where", r"\b(pick ?up|pickup|delivery|address|location|opening hours|hours|open (mon|tue|wed|thu|fri|sat|sun)\w*|at the shop)\b",
     "where and when to get it (pickup, delivery or opening hours)", "Give the pickup place and times, or the delivery area."),
    ("photo", r"!\[[^\]]*\]\([^)]+\)|\b(photo|picture|gallery|instagram)\b", "a photo",
     "Add one good photo; it sells more than any sentence."),
    ("contact", r"\b(phone|email|e-mail|whatsapp|contact|dm|message)\b", "a way to reach you",
     "Add a phone number or email so customers can ask before ordering."),
]
LOCAL_PHASES = [
    {"phase": "Prepare", "when": "T-7 to T-2 days", "goal": "Prices, how to order and pickup times are written down.",
     "gates": ["price", "order", "where"]},
    {"phase": "Soft launch", "when": "T-2 to T-1 days", "goal": "Five regulars or friends order; fix what confuses them.",
     "gates": ["contact"]},
    {"phase": "Local launch", "when": "T-0", "goal": "Post to local groups and your customer list; answer every message that day.",
     "gates": ["photo"]},
    {"phase": "Follow-up", "when": "T+1 to T+7 days", "goal": "Thank first customers; ask for a photo or review.",
     "gates": []},
]
PHASES = [
    {"phase": "Prepare", "when": "T-7 to T-2 days", "goal": "Make the first five minutes work for a stranger.",
     "gates": ["install", "license", "demo"]},
    {"phase": "Soft launch", "when": "T-2 to T-1 days", "goal": "Five friendly users try it; fix what they trip on.",
     "gates": ["contact"]},
    {"phase": "Public launch", "when": "T-0", "goal": "Post to the main channels, answer every comment for the first hours.",
     "gates": ["tests"]},
    {"phase": "Follow-up", "when": "T+1 to T+7 days", "goal": "Write what you learned; ship one fix people asked for.",
     "gates": []},
]


def read(readme):
    p = os.path.expanduser(readme)
    if len(readme) < 1024 and os.path.isfile(p):
        with open(p, encoding="utf-8", errors="replace") as f:
            return f.read()
    return readme


def plain(s):
    """Markdown inline marks removed: links keep their text; bold, code and trailing list punctuation go."""
    s = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", s)  # images and badges go
    s = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = re.sub(r"(\*\*|__|`)", "", s)
    return s.strip().rstrip(";,:").strip()


def profile(text):
    lines, fenced = [], False
    for l in text.splitlines():
        if l.strip().startswith("```"):
            fenced = not fenced
        elif not fenced:
            lines.append(l)
    name = next((plain(l.lstrip("# ")) for l in lines if l.startswith("# ")), "Your project")
    tagline = next((plain(l) for l in lines if plain(l) and not plain(l).startswith(("#", "!", "[", "<", "-", "*", "|", ">"))
                    and not l.startswith(("    ", "\t"))), "")
    features = [plain(re.sub(r"^\s*[-*]\s+", "", l)) for l in lines if re.match(r"^\s*[-*]\s+\S", l)][:6]
    return {"name": name, "tagline": tagline, "features": features}


def plan(readme, launch_date="", kind="software"):
    text = read(readme)
    local = kind not in ("", "software")
    gates, phase_list = (LOCAL_GATES, LOCAL_PHASES) if local else (GATES, PHASES)
    found = {k: bool(re.search(rx, text, re.I | re.M)) for k, rx, _, _ in gates}
    info = {k: (what, fix) for k, _, what, fix in gates}
    phases = []
    for ph in phase_list:
        phases.append(dict(ph, gates=[{"gate": g, "needs": info[g][0], "status": "pass" if found[g] else "fail"} for g in ph["gates"]]))
    risks = [{"risk": f"Missing from the README: {info[k][0]}", "fix": info[k][1]} for k, ok in found.items() if not ok]
    return {"project": profile(text), "launch_date": launch_date, "phases": phases, "risks": risks, "kind": kind or "software",
            "ready": not risks, "gates_passed": sum(found.values()), "gates_total": len(found)}


class StrategistAgent(BasicAgent):
    def __init__(self):
        self.name = "Strategist"
        self.metadata = {
            "name": self.name,
            "description": ("Reads a README (path or text) and returns a phased launch plan (Prepare, Soft launch, "
                            "Public launch, Follow-up) with checkable gates and risks with fixes."),
            "parameters": {"type": "object", "properties": {
                "readme": {"type": "string"}, "launch_date": {"type": "string"}},
                "required": ["readme"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, readme="", launch_date="", kind="software", home=None, **kwargs):
        try:
            if not readme.strip():
                raise ValueError("pass readme: a README path or its text")
            result = plan(readme, launch_date, kind)
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
