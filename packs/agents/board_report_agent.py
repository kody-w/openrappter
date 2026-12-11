"""board_report_agent.py: the weekly board report, built only from the run ledgers.

What's real (verified, with evidence), what was refused (every REJECTED line), what's next (open questions,
what isn't built yet, what to fix), and what it cost. Nothing in it comes from anywhere but the ledgers.
Standard library only.
"""
import datetime
import glob
import json
import os

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/board_report_agent",
    "version": "1.0.0",
    "display_name": "Board Report",
    "description": "Weekly board report from the run ledgers: what's real, what was refused, what's next, what it cost.",
    "tags": ["report", "ledger", "company"],
    "requires_env": [],
    "example_call": "Write this week's board report.",
}


def runs(runs_dir, since):
    out = []
    for p in sorted(glob.glob(os.path.join(os.path.expanduser(runs_dir), "*.json"))):
        try:
            with open(p, encoding="utf-8") as f:
                led = json.load(f)
        except (OSError, ValueError):
            continue
        if led.get("opened", "")[:10] >= since:
            out.append(led)
    return out


def report(runs_dir, today="", days=7):
    end = datetime.date.fromisoformat(today) if today else datetime.date.today()
    since = (end - datetime.timedelta(days=days - 1)).isoformat()
    ls = runs(runs_dir, since)
    real, refused, nxt, usd, secs = [], [], [], 0.0, 0.0
    for led in ls:
        for e in led.get("entries", []):
            if e["status"] == "verified":
                real.append(f"{e['claim']}" + (f" ({e['evidence']})" if e.get("evidence") else ""))
            else:
                refused.append(f"{e['shown']}: {e['claim']}")
                nxt.append(f"Fix or drop: {e['claim']}")
        nxt += led.get("next", [])
        s = led.get("spend") or {}
        usd += s.get("usd", 0.0)
        secs += s.get("seconds", 0.0)
    dedup = lambda xs: list(dict.fromkeys(xs))  # noqa: E731
    real, refused, nxt = dedup(real), dedup(refused), dedup(nxt)
    checked = sum(len(l.get("entries", [])) for l in ls)
    head = (f"{len(ls)} runs, {checked} claims checked / {len(refused)} rejected (distinct), "
            f"${usd:.2f} spent, {secs:.0f}s of run time.")
    md = [f"# Board report: week ending {end.isoformat()}", "", head, "", "## What's real (verified)"]
    md += [f"- {x}" for x in real] or ["- Nothing verified this week."]
    md += ["", "## What was refused"] + ([f"- {x}" for x in refused] or ["- Nothing was refused this week."])
    md += ["", "## What's next"] + ([f"- {x}" for x in nxt] or ["- No open items."])
    md += ["", "Built only from the run ledgers (" + ", ".join(l["run_id"] for l in ls) + "). Nothing was sent anywhere."]
    return {"since": since, "until": end.isoformat(), "runs": len(ls), "real": real, "refused": refused, "next": nxt,
            "spend_usd": round(usd, 4), "headline": head, "markdown": "\n".join(md) + "\n"}


class BoardReportAgent(BasicAgent):
    def __init__(self):
        self.name = "BoardReport"
        self.metadata = {
            "name": self.name,
            "description": ("Weekly board report from the run ledgers in 'runs_dir': what's real, what was refused, "
                            "what's next, spend. Optional 'today' (YYYY-MM-DD), 'days' (default 7), 'out' file."),
            "parameters": {"type": "object", "properties": {
                "runs_dir": {"type": "string"}, "today": {"type": "string"}, "days": {"type": "integer"},
                "out": {"type": "string"}},
                "required": ["runs_dir"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, runs_dir=".", today="", days=7, out="", home=None, **kwargs):
        try:
            result = report(runs_dir, today, int(days))
            if out:
                os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
                with open(out, "w", encoding="utf-8") as f:
                    f.write(result["markdown"])
                result["file"] = os.path.abspath(out)
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
