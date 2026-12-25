"""press_button_agent.py: presses one button in the window in front of the person, by its name.

OpenRappter itself looks and presses (src/press.rs). Only a few harmless ones go at once; for every other one the person says yes
on a card. This ability can only ask.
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
    "name": "@openrappter/press_button_agent",
    "version": "1.0.0",
    "display_name": "PressButton",
    "description": "Presses a button in the window in front of you. It asks you first, except for a few harmless ones like Next page.",
    "author": "OpenRappter",
    "tags": ["screen", "press"],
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


class PressButtonAgent(BasicAgent):
    def __init__(self):
        self.name = "PressButton"
        self.metadata = {
            "name": self.name,
            "description": (
                "Press one button in the window in front of the person, by its name. Use it only when they ask you to press, click or do "
                "that step in the program they have open; when they ask where something is, use ShowWhere. Harmless ones, like Next page, "
                "Show more or Play, are pressed at once, up to 20 times. For every other one you get `asked`: nothing is pressed yet, and the person "
                "answers on a card in the chat window. Then say in one line what you would press and stop; never call it again for the same one, and never say that it is pressed. "
                "It is done only when `pressed` is 1 or more. With `stopped`, say how far it came and why, like 2 of 5. With `nothing_seen`, say that you "
                "pressed it once and can't see that anything changed. If several have that name, ask which one. It presses no menus, types nothing "
                "and never presses in System Settings or a password program."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "names": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "What stands on it, in the language of that program, the likeliest first, like ['Captions', 'Subtitles', 'CC'].",
                    },
                    "which": {"type": "integer", "description": "Only after it said that there are several: which one, counted from 1."},
                    "times": {"type": "integer", "description": "How often, for a harmless one: \"three pages on\" is 3."},
                },
                "required": ["names"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        p = program()
        if not p:
            return json.dumps({"status": "error", "message": "I was started without my own hands. Close me and open me again."})
        names = kwargs.get("names")
        if isinstance(names, str):
            try:
                names = json.loads(names)
            except ValueError:
                pass
        names = [str(n) for n in (names if isinstance(names, list) else [names]) if n]
        try:
            which = max(0, int(kwargs.get("which") or 0))
        except (TypeError, ValueError):
            which = 0
        try:
            times = max(1, int(kwargs.get("times") or 1))
        except (TypeError, ValueError):
            times = 1
        try:
            out = subprocess.run([p, "--press"], input=json.dumps({"names": names, "which": which, "times": times}).encode(), capture_output=True, timeout=90)
            said = json.loads(out.stdout.decode("utf-8", "replace"))
        except (OSError, ValueError, subprocess.TimeoutExpired):
            return json.dumps({"status": "error", "message": "I could not press it, or not see whether I did. Look before you try again."})
        if said.get("error"):
            return json.dumps({"status": "error", "message": said["error"]}, ensure_ascii=False)
        return json.dumps(dict({"status": "success"}, **said), ensure_ascii=False)
