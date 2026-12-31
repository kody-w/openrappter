"""summarizer_agent.py: writes a short summary from checked claims only, and lists what could not be verified.

Input is the Fact Checker's result. Verified claims are kept with their citation; everything else goes in a
"Could not verify" list, never in the summary. Standard library only.
"""
import json

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/summarizer_agent",
    "version": "1.0.0",
    "display_name": "Summarizer",
    "description": "Summarizes only the verified claims, with citations, and lists the claims it could not verify.",
    "author": "OpenRappter",
    "category": "research",
    "tags": ["research", "summary"],
    "requires_env": [],
    "example_call": "Summarize the checked claims.",
}


def summarize(checked, title="Summary"):
    results = checked.get("results", []) if isinstance(checked, dict) else list(checked)
    ok = [r for r in results if r.get("status") == "verified"]
    bad = [r for r in results if r.get("status") != "verified"]
    out = [f"# {title}", ""]
    out += [f"- {r['claim']} [{r['cite']}]" for r in ok] or ["- Nothing could be verified."]
    if bad:
        out += ["", "## Could not verify"]
        out += [f"- {r['claim']} ({r['status']}: {r.get('why', '')})" for r in bad]
    return {"markdown": "\n".join(out), "verified": len(ok), "flagged": len(bad)}


class SummarizerAgent(BasicAgent):
    def __init__(self):
        self.name = "Summarizer"
        self.metadata = {
            "name": self.name,
            "description": ("Turns the Fact Checker's result into a markdown summary of verified claims with "
                            "citations, plus a 'Could not verify' list."),
            "parameters": {"type": "object", "properties": {
                "checked": {"type": "object", "description": "The Fact Checker's JSON result."},
                "title": {"type": "string"}},
                "required": ["checked"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, checked=None, title="Summary", home=None, **kwargs):
        try:
            if isinstance(checked, str):
                checked = json.loads(checked)
            result = summarize(checked or {}, title)
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
