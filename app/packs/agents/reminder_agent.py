"""reminder_agent.py: keeps reminders with a date and tells you what is due or overdue on any day.

Reminders live in <home>/memory/reminders.json, so they survive restarts and are there tomorrow. Standard library only.
"""
import datetime
import hashlib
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
    "name": "@openrappter/reminder_agent",
    "version": "1.0.0",
    "display_name": "Reminder",
    "description": "Keeps dated reminders and lists what is due or overdue on a given day.",
    "author": "OpenRappter",
    "category": "productivity",
    "tags": ["reminders", "tasks", "memory"],
    "requires_env": [],
    "example_call": "Remind me on Friday to send the report.",
}


def path(home):
    return os.path.join(home or os.getcwd(), "memory", "reminders.json")


def load(home):
    try:
        with open(path(home), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return []


def save(home, items):
    os.makedirs(os.path.dirname(path(home)), exist_ok=True)
    with open(path(home), "w", encoding="utf-8") as f:
        json.dump(items, f, indent=1, ensure_ascii=False)


class ReminderAgent(BasicAgent):
    def __init__(self):
        self.name = "Reminder"
        self.metadata = {
            "name": self.name,
            "description": ("action=add stores 'text' due on 'due' (YYYY-MM-DD); action=due lists reminders due or "
                            "overdue on 'date'; action=clear marks one done by id."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["add", "due", "clear"]},
                "text": {"type": "string"}, "due": {"type": "string"}, "date": {"type": "string"},
                "id": {"type": "string"}},
                "required": ["action"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="due", text="", due="", date="", id="", home=None, **kwargs):
        today = date or datetime.date.today().isoformat()
        try:
            items = load(home)
            if action == "add":
                datetime.date.fromisoformat(due)
                rid = hashlib.sha256(f"{text}|{due}".encode("utf-8")).hexdigest()[:8]
                if not any(i["id"] == rid for i in items):
                    items.append({"id": rid, "text": text, "due": due, "set_on": today, "cleared": False})
                save(home, items)
                result = {"added": rid, "due": due, "total": len(items)}
            elif action == "clear":
                for i in items:
                    if i["id"] == id:
                        i["cleared"] = True
                save(home, items)
                result = {"cleared": id}
            else:
                open_items = [i for i in items if not i["cleared"] and i["due"] <= today]
                result = {"date": today,
                          "due_today": [i for i in open_items if i["due"] == today],
                          "overdue": [i for i in open_items if i["due"] < today]}
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
