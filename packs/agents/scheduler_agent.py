"""scheduler_agent.py: turns a launch plan and channel drafts into a run of show: what happens, when, in order.

Times are written as offsets from the launch moment and, when a launch date is given, as dates. Posting a
channel whose drafts still have unverified claims is marked "hold" until they are fixed. Standard library only.
"""
import datetime
import json

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/scheduler_agent",
    "version": "1.0.0",
    "display_name": "Scheduler",
    "description": "Builds a launch run of show from the plan and drafts, holding any post with unverified claims.",
    "author": "OpenRappter",
    "category": "marketing",
    "tags": ["launch", "schedule"],
    "requires_env": [],
    "example_call": "Make a run of show for launch day next Tuesday.",
}

OFFSETS = {"Prepare": -7, "Soft launch": -2, "Public launch": 0, "Follow-up": 1}
SLOTS = [("hn", "00:00", "Post Show HN, then stay to answer comments"), ("x", "00:30", "Post the X thread"),
         ("reddit", "02:00", "Post to one fitting subreddit"), ("ph", "+1d", "Product Hunt (its own day)")]


def run_of_show(plan, drafts=None, checked=None, launch_date=""):
    flagged = {r["claim"] for r in (checked or {}).get("results", []) if r.get("status") != "verified"}
    start = datetime.date.fromisoformat(launch_date) if launch_date else None
    rows = []

    def day(off):
        return (start + datetime.timedelta(days=off)).isoformat() if start else f"T{off:+d}d"
    for ph in (plan or {}).get("phases", []):
        off = OFFSETS.get(ph["phase"], 0)
        failing = [g["needs"] for g in ph.get("gates", []) if g.get("status") == "fail"]
        rows.append({"when": day(off), "what": f"{ph['phase']}: {ph['goal']}",
                     "status": "blocked: add " + ", ".join(failing) if failing else "ready"})
    for ch, at, what in SLOTS:
        d = (drafts or {}).get("drafts", {}).get(ch)
        if not d:
            continue
        bad = [c for c in flagged if c.rstrip(".").lower() in (d["title"] + " " + d["body"]).lower()]
        when = day(1) if at == "+1d" else f"{day(0)} +{at}"
        rows.append({"when": when, "what": f"{what} ({d['channel']})",
                     "status": f"hold: {len(bad)} unverified claim(s)" if bad else "ready", "unverified": bad})
    return {"launch_date": launch_date, "run_of_show": rows,
            "holds": sum(r["status"] != "ready" for r in rows)}


class SchedulerAgent(BasicAgent):
    def __init__(self):
        self.name = "Scheduler"
        self.metadata = {
            "name": self.name,
            "description": ("Makes a run of show from the Strategist's plan, the Channel Planner's drafts and the "
                            "Fact Checker's result. Posts with unverified claims are put on hold."),
            "parameters": {"type": "object", "properties": {
                "plan": {"type": "object"}, "drafts": {"type": "object"}, "checked": {"type": "object"},
                "launch_date": {"type": "string", "description": "YYYY-MM-DD"}},
                "required": ["plan"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, plan=None, drafts=None, checked=None, launch_date="", home=None, **kwargs):
        try:
            plan, drafts, checked = [json.loads(x) if isinstance(x, str) else x for x in (plan, drafts, checked)]
            result = run_of_show(plan, drafts, checked, launch_date)
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
