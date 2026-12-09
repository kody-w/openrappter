"""Space check: how much room is left on the disk a folder is on. Standard library only."""
import json, os, shutil
from basic_agent import BasicAgent

PLACES = {"home": "~", "downloads": "~/Downloads", "desktop": "~/Desktop", "documents": "~/Documents"}


def where(folder):
    f = (folder or "home").strip()
    return os.path.expanduser(PLACES.get(f.lower().strip(" ./"), f))


class SpaceCheckAgent(BasicAgent):
    def __init__(self):
        super().__init__("SpaceCheck", {"name": "SpaceCheck", "description": "How much free space is left on the disk a folder is on.",
            "parameters": {"type": "object", "properties": {"folder": {"type": "string", "description": "Which folder: home, Downloads, Desktop, Documents, or a path."}}, "required": ["folder"]}})

    def perform(self, folder="home", **_):
        p = where(folder)
        if not os.path.isdir(p): return json.dumps({"status": "error", "error": f"there's no folder at {folder}"})
        u = shutil.disk_usage(p); gb = lambda b: round(b / 1e9, 1)
        return json.dumps({"status": "ok", "GB_free": gb(u.free), "GB_in_all": gb(u.total), "percent_full": round(100 * u.used / u.total)})
