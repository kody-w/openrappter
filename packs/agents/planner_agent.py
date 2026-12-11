"""planner_agent.py: makes today's plan and remembers it, so tomorrow starts with what was left undone.

Each day is kept in <home>/memory/days.json: the plan, what got done, and a note. A new day's plan begins with
the last earlier day's unfinished items (carried over, oldest first), then new items by urgency. Standard library only.
"""
import datetime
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
    "name": "@openrappter/planner_agent",
    "version": "1.0.0",
    "display_name": "Planner",
    "description": "Plans the day from triaged items, remembers what got done, and carries the rest into tomorrow.",
    "author": "OpenRappter",
    "category": "productivity",
    "tags": ["planning", "tasks", "memory"],
    "requires_env": [],
    "example_call": "Plan my day.",
}

ORDER = {"now": 0, "today": 1, "later": 2}


def path(home):
    return os.path.join(home or os.getcwd(), "memory", "days.json")


def load(home):
    try:
        with open(path(home), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save(home, days):
    os.makedirs(os.path.dirname(path(home)), exist_ok=True)
    with open(path(home), "w", encoding="utf-8") as f:
        json.dump(days, f, indent=1, ensure_ascii=False)


def previous(days, date):
    earlier = sorted(d for d in days if d < date)
    return earlier[-1] if earlier else None


def unfinished(day):
    done = set(day.get("done", []))
    return [i for i in day.get("plan", []) if i["id"] not in done]


def plan(home, date, triaged=None, capacity=5, note=""):
    days = load(home)
    prev = previous(days, date)
    carried = [dict(i, carried_from=i.get("carried_from") or prev) for i in unfinished(days[prev])] if prev else []
    fresh = []
    if triaged:
        b = triaged.get("buckets", triaged) if isinstance(triaged, dict) else {}
        for name in ("now", "today", "later"):
            fresh += [dict(i, bucket=name) for i in b.get(name, [])]
    seen, items = set(), []
    for i in carried + sorted(fresh, key=lambda i: ORDER.get(i.get("bucket"), 3)):
        if i["id"] not in seen:
            seen.add(i["id"])
            items.append(i)
    today, overflow = items[:capacity], items[capacity:]
    days[date] = {"plan": today, "done": days.get(date, {}).get("done", []), "overflow": overflow,
                  "note": note or days.get(date, {}).get("note", "")}
    save(home, days)
    return {"date": date, "plan": today, "overflow": overflow, "carried_over": [i["text"] for i in carried],
            "yesterday": recap(days, prev) if prev else None}


def recap(days, date):
    d = days.get(date, {})
    return {"date": date, "done": [i["text"] for i in d.get("plan", []) if i["id"] in set(d.get("done", []))],
            "not_done": [i["text"] for i in unfinished(d)], "note": d.get("note", "")}


def mark_done(home, date, ids):
    days = load(home)
    day = days.setdefault(date, {"plan": [], "done": []})
    by_text = {i["text"].lower(): i["id"] for i in day["plan"]}
    for x in ids:
        x = by_text.get(str(x).lower(), x)
        if x not in day["done"]:
            day["done"].append(x)
    save(home, days)
    return recap(days, date)


class PlannerAgent(BasicAgent):
    def __init__(self):
        self.name = "Planner"
        self.metadata = {
            "name": self.name,
            "description": ("action=plan makes the day's plan from the Triage result (carrying over yesterday's "
                            "unfinished items first); action=done marks items done (ids or exact texts); action=recap "
                            "tells what happened on a date. Dates are YYYY-MM-DD."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["plan", "done", "recap"]},
                "date": {"type": "string"}, "triaged": {"type": "object"},
                "items": {"type": "array", "items": {"type": "string"}},
                "capacity": {"type": "integer"}, "note": {"type": "string"}},
                "required": ["action"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="recap", date="", triaged=None, items=None, capacity=5, note="", home=None, **kwargs):
        date = date or datetime.date.today().isoformat()
        try:
            if isinstance(triaged, str):
                triaged = json.loads(triaged)
            if action == "done":
                result = mark_done(home, date, items or [])
            elif action == "recap":
                result = recap(load(home), date)
            else:
                result = plan(home, date, triaged, int(capacity), note)
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
