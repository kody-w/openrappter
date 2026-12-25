"""LongJob: OpenRappter does a long job by itself, with its own deck of abilities, while the person goes on talking.

"Work through my downloads folder until it is sorted", "do these three things at the same time and tell me when they are
done", "how is that job going?", "stop it". OpenRappter does the work (src/play.rs); this file only passes the words on.
Standard library only.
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
    "name": "@openrappter/long_job_agent",
    "version": "1.0.0",
    "display_name": "Long Job",
    "description": "Do a long job in the background, with its own deck of abilities, and show what came of it.",
    "author": "OpenRappter",
    "tags": [],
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


class LongJobAgent(BasicAgent):
    def __init__(self):
        self.name = "LongJob"
        self.metadata = {
            "name": self.name,
            "description": (
                "Do a job that takes many steps by itself in the background, on this computer, while the person goes on talking; several run at the same time. "
                "Use it when the person asks for work that goes on until it is done, for several jobs at once, or asks how such a job stands, to change something in it, or to stop it. "
                "Also when they want to be reminded or told something at a time or in some minutes, a timer too: `remind`, never a page you draw. "
                "Also for work at a time: every Monday at 8, each evening, tomorrow at 7; and for whatever lands in a folder: when a new bill comes into Downloads. "
                "Never for something that can be answered now."),
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["start", "list", "tell", "stop", "decks"], "description": "start: begin. list: how the jobs stand, and for a planned one what came of it each time (`before`: day and note), as for \"how did that price move?\". tell: pass on what the person wants changed or added in one that is under way, or take a finished one further with all it knew. stop: end one. decks: which decks there are."},
                    "jobs": {"type": "array", "items": {"type": "string"}, "description": (
                        "For start: each job whole, in the person's words, with every name, place and limit it needs, because it does not see this talk. What you remember of them it knows. "
                        "The first line is what the person sees in their list: a few plain words of theirs, like 'My open errands'; how it is to be done goes on the lines below. Several run side by side.")},
                    "remind": {"type": "string", "description": "For start, in place of jobs: at that time they are only told these words, on a card and aloud, like 'Take the bread out'. With in_minutes, or a time."},
                    "phone": {"type": "boolean", "description": "With remind: it shall ring on their phone too, because they said so or will be away from this computer. The answer's `phone` says whether that worked; pass that on."},
                    "in_minutes": {"type": "number", "description": "For start: so many minutes from now; half a minute is 0.5. It is counted here, so never work out a clock time from it yourself."},
                    "deck": {"type": "string", "description": "For start: a deck the person named. Left out, it picks its own abilities."},
                    "time": {"type": "string", "description": "For start, when the person names a time: like 08:00. Left out, it begins now. Never put the time into jobs."},
                    "days": {"type": "string", "description": "With time, when it comes again and again: every day, weekdays, like Monday, Thursday, or a day of the month: the 1st of every month, last day of the month. Every year: `every year`, with `date`."},
                    "date": {"type": "string", "description": "With time, when it is for one day, or for that day of every year: like 2026-12-28. Left out with no days, it is the next time it is that late."},
                    "folder": {"type": "string", "description": "For start, in place of a time: the job is done each time something new lands in this folder. Its name or place, as the person said it. Or one file of theirs, by its name: then it is done each time that file changes. In jobs, say what to do with the new file."},
                    "id": {"type": "string", "description": "For tell and stop: the job's id from list."},
                    "words": {"type": "string", "description": "For tell: what the person says about it, whole, in their words."},
                },
                "required": ["action"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        p = program()
        if not p:
            return json.dumps({"status": "error", "message": "I was started without my own hands. Close me and open me again."})
        action = kwargs.get("action") if kwargs.get("action") in ("start", "list", "tell", "stop", "decks") else "list"
        args = [p, "--play", action]
        if action == "start":
            jobs = kwargs.get("jobs") or []
            jobs = [j.strip() for j in ([jobs] if isinstance(jobs, str) else jobs) if isinstance(j, str) and j.strip() and not j.strip().startswith("--")]
            remind = " ".join(str(kwargs.get("remind") or "").split())
            if remind and not remind.startswith("--"):
                jobs = [remind[:400]]
                args += ["--only", "say"]
                if kwargs.get("phone") in (True, "true", "yes"):
                    args += ["--phone", "yes"]
            if not jobs:
                return json.dumps({"status": "error", "message": "Say what the job is."})
            if isinstance(kwargs.get("deck"), str) and kwargs["deck"].strip():
                args += ["--deck", kwargs["deck"].strip()]
            folder = str(kwargs.get("folder") or "").strip()
            if folder and not folder.startswith("--"):
                args += ["--folder", folder]
            soon = kwargs.get("in_minutes")
            soon = str(soon).strip() if soon not in (None, "", 0, "0") else ""
            if soon and not soon.startswith("-") and "--folder" not in args:
                args += ["--in", soon]
            for flag, word in () if "--folder" in args or "--in" in args else (("--at", "time"), ("--days", "days"), ("--date", "date")):
                said = kwargs.get(word)
                said = ", ".join(map(str, said)) if isinstance(said, list) else said
                if word == "time" and str(said or "").strip().lower() in ("", "now", "none", "null", "immediately"):
                    break   # it begins now; days without a time say nothing
                if isinstance(said, str) and said.strip() and not said.strip().startswith("--"):
                    args += [flag, said.strip()]
            args += jobs[:16]
        elif action == "stop":
            args.append(str(kwargs.get("id") or ""))
        elif action == "tell":
            words = str(kwargs.get("words") or "").strip()
            if not words:
                return json.dumps({"status": "error", "message": "Say what the job should be told."})
            args += [str(kwargs.get("id") or ""), words]
        try:
            out = subprocess.run(args, capture_output=True, timeout=30, stdin=subprocess.DEVNULL)
        except (OSError, subprocess.TimeoutExpired):
            return json.dumps({"status": "error", "message": "I could not reach my own hands just now."})
        words = out.stdout.decode("utf-8", "replace").strip()
        if out.returncode != 0 and "There is no deck called" in words and "--deck" in args and not kwargs.get("_again"):
            # A deck nobody has is no reason to leave the job: it picks its own abilities.
            return self.perform(**{**kwargs, "deck": None, "_again": True})
        return json.dumps({"status": "success" if out.returncode == 0 else "error", "message": words[:20000]})
