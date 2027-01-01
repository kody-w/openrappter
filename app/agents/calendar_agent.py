"""calendar_agent.py: dates as a calendar file the person opens; their own calendar asks before it takes them in.

The file is made by OpenRappter itself (src/dates.rs), which looks at every day first. Nothing gets into a calendar without
the person. What stands in it can be read once they allowed it to macOS.
"""
import json
import os
import subprocess

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/calendar_agent",
    "version": "1.1.0",
    "display_name": "Calendar",
    "description": "What is on your week, and dates from a letter or a talk into your calendar.",
    "author": "OpenRappter",
    "tags": ["calendar"],
    "category": "productivity",
}


def program():
    # Only OpenRappter's own program, named by itself. Never whatever else shares the name.
    p = os.environ.get("OPENRAPPTER_BIN")
    if p and os.path.isfile(p):
        return p
    note = os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.expanduser("~/.openrappter"), "program")
    try:
        with open(note, encoding="utf-8") as f:
            p = f.read().strip()
    except OSError:
        return None
    return p if os.path.isfile(p) else None


class CalendarAgent(BasicAgent):
    def __init__(self):
        self.name = "Calendar"
        self.metadata = {
            "name": self.name,
            "description": (
                "Look into the person's calendar with `look`, when they ask what is on, whether they are free or whether something clashes; the first time macOS asks them. "
                "Before you plan a job that will need the calendar, look once yourself now: macOS can only ask while they are here. "
                "Put dates in their calendar with `dates`: appointments, a school's dates, when a bill is due. It makes one calendar "
                "file that stands under your answer; they press it, and their calendar asks before it takes the dates in. So say "
                "that they press it, never that it is in the calendar already. Take the days from what they said or from a file "
                "they gave (ReadFile first); invent no day and no hour, and leave out what you don't know. All dates in one call. "
                "To change some, make only those again; when one moves to another day, with `was_day`. "
                "Just asked to remind them, you do it yourself with LongJob's `remind`, not here: then nothing is left for them to press. "
                "One that shall ring on their phone too is LongJob's `remind` with `phone`; only when that says it can't, it belongs here, with "
                "`remind_minutes` (0 is at the time itself): a calendar their phone shares shows it there."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "look": {
                        "type": "object",
                        "description": "Which days to look at. Left empty: from today, a week.",
                        "properties": {
                            "from": {"type": "string", "description": "The first day, like 2027-05-15."},
                            "to": {"type": "string", "description": "The last day."},
                            "find": {"type": "string", "description": "Only what has this word in it, like dentist."},
                        },
                    },
                    "name": {"type": "string", "description": "What the file is called, like 'School year 2027'."},
                    "dates": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "what": {"type": "string", "description": "What it is, in a few words."},
                                "day": {"type": "string", "description": "Like 2027-05-15. A paper without a year means the next such day."},
                                "weekday": {"type": "string", "description": "The weekday, only when the paper or the person names it: it shows whether the day is right."},
                                "from": {"type": "string", "description": "Like 08:30. Left out, it takes the whole day."},
                                "to": {"type": "string", "description": "Like 15:00. Left out, it takes an hour."},
                                "last_day": {"type": "string", "description": "The last day, when it takes more than one."},
                                "every": {"type": "string", "enum": ["day", "week", "two weeks", "month", "year"]},
                                "until": {"type": "string", "description": "The last day it comes again."},
                                "not_on": {"type": "array", "items": {"type": "string"}, "description": "Days it leaves out, like a holiday."},
                                "was_day": {"type": "string", "description": "The day it was on before, when it moves to another day: else it stands there twice."},
                                "where": {"type": "string"},
                                "note": {"type": "string", "description": "What to bring, how much, a number to call."},
                                "remind_minutes": {"type": "integer", "description": "Remind this long before, when they want it: 0 is at the time itself, 60 an hour before, 1440 a day. For a whole day it rings at 9:00: 0 that morning, 1440 the morning before, 10080 a week before."},
                            },
                            "required": ["what", "day"],
                        },
                    },
                },
                "required": [],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        p = program()
        if not p:
            return json.dumps({"status": "error", "message": "I was started without my own hands. Close me and open me again."})
        look = kwargs.get("look")
        if isinstance(look, str):
            try:
                look = json.loads(look)
            except ValueError:
                look = {}
        dates = kwargs.get("dates")
        if isinstance(dates, str):
            try:
                dates = json.loads(dates)
            except ValueError:
                dates = None
        dates = [d for d in (dates if isinstance(dates, list) else [dates]) if isinstance(d, dict)]
        try:
            out = subprocess.run([p, "--dates"], input=json.dumps({"look": look if isinstance(look, dict) else {}} if not dates else {"name": str(kwargs.get("name") or ""), "dates": dates}).encode(), capture_output=True, timeout=90)
            said = json.loads(out.stdout.decode("utf-8", "replace"))
        except (OSError, ValueError, subprocess.TimeoutExpired):
            return json.dumps({"status": "error", "message": "I could not work with the calendar just now."})
        if said.get("error"):
            return json.dumps({"status": "error", "message": said["error"]}, ensure_ascii=False)
        return json.dumps(dict({"status": "success"}, **said), ensure_ascii=False)
