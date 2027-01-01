"""KeepAnEye: an ability that looks at something looks again and again by itself, without an AI, and the person hears when something is wrong.

"Keep an eye on the boiler", "what are you keeping an eye on?", "you can stop watching that". OpenRappter does it (src/eye.rs); this file only passes
the words on. Standard library only.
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
    "name": "@openrappter/keep_an_eye_agent",
    "version": "1.0.0",
    "display_name": "Keep an Eye on It",
    "description": "Lets an ability look again and again by itself, without an AI, and tells the person when something is wrong.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}


def program():
    """OpenRappter's own program, named by itself. Never whatever else shares the name."""
    p = os.environ.get("OPENRAPPTER_BIN")
    if p and os.path.isfile(p):
        return p
    try:
        with open(os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.expanduser("~/.openrappter"), "program"), encoding="utf-8") as f:
            p = f.read().strip()
    except OSError:
        return None
    return p if os.path.isfile(p) else None


class KeepAnEyeAgent(BasicAgent):
    def __init__(self):
        self.name = "KeepAnEye"
        self.metadata = {
            "name": self.name,
            "description": ("For \"keep an eye on ...\", \"what are you keeping an eye on?\" and \"stop watching ...\". An ability that is here already and only looks (its file says so: tags look-only; any other is refused. For this computer's disk and battery it is ThisComputer) then looks again and again by itself, "
                            "without an AI, and the person hears once when something is wrong. They are asked before it begins. When no ability here can look at that, say so. Something at a fixed time, or that an AI has to think about, is LongJob."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["look", "stop", "list"], "description": "look: from now on. stop: no longer. list: what looks by itself, and what it found last."},
                "ability": {"type": "string", "description": "The exact name of the ability, with look and stop."},
                "minutes": {"type": "integer", "description": "With look: how often, 5 to 1440. 60 when they don't say."},
            }, "required": ["action"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="list", ability=None, minutes=None, **kwargs):
        say = lambda ok, words: json.dumps({"status": "success" if ok else "error", "message": words}, ensure_ascii=False)
        ability = str(ability or "").strip()
        if action not in ("look", "stop", "list"):
            return say(False, "There is look, stop and list.")
        if action != "list" and (not ability or ability.startswith("-")):
            return say(False, "Say which ability.")
        p = program()
        if not p:
            return say(False, "Only OpenRappter can look again and again, and it isn't here.")
        try:
            words = {"look": ["watch", ability, str(int(minutes or 60))], "stop": ["unwatch", ability], "list": []}[action]
            r = subprocess.run([p, "--eye"] + words, capture_output=True, timeout=330, stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            return say(r.returncode == 0, (r.stdout or r.stderr).decode("utf-8", "replace").strip()[:2000])
        except (OSError, ValueError, TypeError, subprocess.TimeoutExpired) as e:
            return say(False, "It didn't work: %s" % e)


if __name__ == "__main__":
    print(KeepAnEyeAgent().perform())
