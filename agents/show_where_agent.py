"""show_where_agent.py: shows the person where a button is, with a mark on it in the window in front of them.

OpenRappter itself looks and marks (src/show_where.rs). The mark never presses anything: the person does, and it goes by itself.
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
    "name": "@openrappter/show_where_agent",
    "version": "1.0.0",
    "display_name": "ShowWhere",
    "description": "Shows where a button is, with a mark on it. You press it yourself.",
    "author": "OpenRappter",
    "tags": ["screen", "help"],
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


class ShowWhereAgent(BasicAgent):
    def __init__(self):
        self.name = "ShowWhere"
        self.metadata = {
            "name": self.name,
            "description": (
                "Show the person where a button, a switch or a menu is in the window in front of them: a green mark on it for a few "
                "seconds. Use it when they ask where something is or how to do something in the program they have open. It never "
                "presses anything, so say that they press it. The mark goes as soon as the window changes. For several steps, show one, "
                "and the next when they say that they did it. If several have that name, ask which one, or name what you see; never guess. "
                "In a menu the mark stands on the menu's name, and `then` is the way inside it: tell them the whole way at once, as an open menu can't be marked. "
                "With `shut`, the program hides its window from you: say that you can't see into it, not that the button isn't there. "
                "If it is not there, you get the names of the buttons and menus that are: take the right one of these, or say plainly "
                "that you don't see it among the buttons that program shows you, as it may hide some. Never say that a mark is there unless `marked` is true."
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
            out = subprocess.run([p, "--show-where"], input=json.dumps({"names": names, "which": which}).encode(), capture_output=True, timeout=20)
            said = json.loads(out.stdout.decode("utf-8", "replace"))
        except (OSError, ValueError, subprocess.TimeoutExpired):
            return json.dumps({"status": "error", "message": "I could not look at the window just now."})
        if said.get("error"):
            return json.dumps({"status": "error", "message": said["error"]}, ensure_ascii=False)
        return json.dumps(dict({"status": "success"}, **said), ensure_ascii=False)
