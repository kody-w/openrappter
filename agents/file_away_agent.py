"""file_away_agent.py: propose where files go and what they are called. The person says yes in the window.

This ability moves nothing. It hands the list to OpenRappter (src/filing.rs), which shows it to the person with a button.
Only files and folders the person handed over can be in it. Nothing is deleted or replaced, and one press puts it all back.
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
    "name": "@openrappter/file_away_agent",
    "version": "1.0.0",
    "display_name": "File Away",
    "description": "Propose where files go and what they are called; the person says yes.",
    "author": "OpenRappter",
    "tags": ["files"],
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


class FileAwayAgent(BasicAgent):
    def __init__(self):
        self.name = "FileAway"
        self.metadata = {
            "name": self.name,
            "description": (
                "Rename files the person handed over, or move them into folders: 'put the bills into 2027 and name them by "
                "who and when'. It only proposes: the person sees the list and says yes or no with a button, so never say it "
                "is done, and don't ask for a yes yourself. Read the files with ReadFile first when their names must say what "
                "is in them. All files in one call."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "moves": {
                        "type": "array",
                        "description": "One entry for each file.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "file": {"type": "string", "description": "Its name now, as ReadFile shows it."},
                                "name": {"type": "string", "description": "Its new name, like 'River Water 2027-01-03'. Left out, it keeps its name."},
                                "folder": {"type": "string", "description": "The folder inside the one it lies in, like 2027 or 2027/Water; or another folder the person handed over, by its name. It is made when it is not there. Left out, it stays in its folder."},
                            },
                            "required": ["file"],
                        },
                    },
                },
                "required": ["moves"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        p = program()
        if not p:
            return json.dumps({"status": "error", "message": "I was started without my own hands. Close me and open me again."})
        moves = kwargs.get("moves")
        if isinstance(moves, str):
            try:
                moves = json.loads(moves)
            except ValueError:
                moves = None
        moves = [m for m in (moves if isinstance(moves, list) else [moves]) if isinstance(m, dict) and m.get("file")]
        if not moves:
            return json.dumps({"status": "error", "message": "Say which files, and where each one goes."})
        moves = [{k: str(m.get(k) or "") for k in ("file", "name", "folder")} for m in moves]
        try:
            out = subprocess.run([p, "--file-away", json.dumps(moves)], capture_output=True, timeout=30, stdin=subprocess.DEVNULL)
        except (OSError, subprocess.TimeoutExpired):
            return json.dumps({"status": "error", "message": "I could not reach my own hands just now."})
        words = out.stdout.decode("utf-8", "replace").strip()
        return json.dumps({"status": "success" if out.returncode == 0 else "error", "message": words[:20000]})
