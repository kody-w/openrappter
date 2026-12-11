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
    s = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", s)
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


def plan(readme, launch_date=""):
    text = read(readme)
    found = {k: bool(re.search(rx, text, re.I | re.M)) for k, rx, _, _ in GATES}
    info = {k: (what, fix) for k, _, what, fix in GATES}
    phases = []
    for ph in PHASES:
        phases.append(dict(ph, gates=[{"gate": g, "needs": info[g][0], "status": "pass" if found[g] else "fail"} for g in ph["gates"]]))
    risks = [{"risk": f"Missing from the README: {info[k][0]}", "fix": info[k][1]} for k, ok in found.items() if not ok]
    return {"project": profile(text), "launch_date": launch_date, "phases": phases, "risks": risks,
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

    def perform(self, readme="", launch_date="", home=None, **kwargs):
        try:
            if not readme.strip():
                raise ValueError("pass readme: a README path or its text")
            result = plan(readme, launch_date)
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
