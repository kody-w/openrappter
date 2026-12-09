"""Big files: the largest files in a folder, and which of them haven't been opened in a while. Standard library only."""
import json, os, time
from basic_agent import BasicAgent

PLACES = {"home": "~", "downloads": "~/Downloads", "desktop": "~/Desktop", "documents": "~/Documents"}


def where(folder):
    f = (folder or "").strip()
    return os.path.expanduser(PLACES.get(f.lower().strip(" ./"), f))


def files(root, limit=20000):
    n = 0
    for d, dirs, fs in os.walk(root):
        dirs[:] = [x for x in dirs if not x.startswith(".") and not x.endswith(".app")]
        for f in fs:
            p = os.path.join(d, f)
            try: s = os.stat(p, follow_symlinks=False)
            except OSError: continue
            yield p, s; n += 1
            if n >= limit: return


class BigFilesAgent(BasicAgent):
    def __init__(self):
        super().__init__("BigFiles", {"name": "BigFiles", "description": "The largest files in a folder, optionally only ones not opened for some days.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["largest", "older"]},
                "folder": {"type": "string", "description": "Which folder: Downloads, Desktop, Documents, home, or a path."},
                "days": {"type": "string", "description": "Only files not opened for at least this many days."}}, "required": ["action", "folder"]}})

    def perform(self, action="largest", folder="", days="", **_):
        p = where(folder)
        if not os.path.isdir(p): return json.dumps({"status": "error", "error": f"there's no folder at {folder}"})
        found = list(files(p))
        if action == "older":
            try: d = float("".join(c for c in str(days) if c.isdigit() or c == ".") or "30")
            except ValueError: d = 30
            cut = time.time() - d * 86400
            found = [(f, s) for f, s in found if s.st_atime < cut]
        top = sorted(found, key=lambda x: -x[1].st_size)[:5]
        return json.dumps({"status": "ok", "files": [{"key": {"name": os.path.basename(f), "MB": round(s.st_size / 1e6)}} for f, s in top],
                           "MB_in_those": round(sum(s.st_size for _, s in top) / 1e6)})
