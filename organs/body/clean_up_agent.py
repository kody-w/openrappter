"""CleanUp: frees room on this computer from its own short list, and from nowhere else. Needs no model.

It takes no path from anyone. On the list are only downloads that programs keep and fetch again when they need them, and of those
only files older than two days, so that nothing is taken from a program at work. Links are never followed.
"""
import hashlib
import json
import os
import shutil
import sys
import time
from pathlib import Path

try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            self.name, self.metadata = name, metadata

__manifest__ = {
    "schema": "rapp-agent/1.0", "name": "@openrappter/clean_up", "version": "1.0.0", "display_name": "Clean up",
    "description": "Frees room from a short safe list of download caches, after a yes.",
    "author": "openrappter", "tags": ["disk", "clean", "cache"], "category": "devtools", "requires_env": [], "dependencies": ["@rapp/basic_agent"],
}


def answer(message, status="success", **more):
    return json.dumps({"status": status, "message": message, **more}, ensure_ascii=False)


def asks(title, detail, *about):
    """Nothing is done before a yes. The code stands for exactly this: when anything of it changes, the yes no longer counts.
    Only OpenRappter shows a card and keeps the code from the model. Anywhere else the model could say yes for the person, so there it is a no."""
    if os.environ.get("OPENRAPPTER_ASKS") != "1":
        return None, answer(f"{title}\n{detail}\nNothing is done: here nobody can ask the person without the model being able to answer for them. OpenRappter can, with the same words after: openrappter --task", "error")
    code = hashlib.sha256(json.dumps(about, sort_keys=True).encode()).hexdigest()[:16]
    return code, answer(f"{title}\n{detail}\nNothing is done yet. Only when the person says yes: the same call again with approved set to {code}.",
                        "asks", title=title, detail=detail, approved=code)


GB, OLD = 1e9, 2 * 86400


def kinds():
    home = Path.home()
    if sys.platform == "win32":
        local = home / "AppData/Local"
        return {"node": ("Node's download cache", local / "npm-cache/_cacache"), "python": ("Python's download cache", local / "pip/cache")}
    caches = home / ("Library/Caches" if sys.platform == "darwin" else ".cache")
    more = {"homebrew": ("Homebrew's downloads", caches / "Homebrew/downloads")} if sys.platform == "darwin" else {}
    return {"node": ("Node's download cache", home / ".npm/_cacache"), "python": ("Python's download cache", caches / "pip"), **more}


def old_files(folder):
    found, now = [], time.time()
    if folder.is_symlink() or not folder.is_dir():
        return found
    for here, folders, names in os.walk(folder, followlinks=False):
        for name in names:
            path = os.path.join(here, name)
            try:
                s = os.lstat(path)
            except OSError:
                continue
            if not os.path.islink(path) and now - s.st_mtime > OLD:
                found.append((path, s.st_size))
    return found


class CleanUpAgent(BasicAgent):
    def __init__(self):
        self.name = "CleanUp"
        self.metadata = {"name": self.name, "description": "Frees room on this computer. look: what can go and how much it is. clear: clears it; it asks first. It has its own short list and cannot delete anything a person names.",
                         "asks_first": ["clear"], "takes_seconds": 600,
                         "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["look", "clear"], "description": "look changes nothing"},
                                        "query": {"type": "string", "description": "clear: only this kind (node, python, homebrew)"}, "approved": {"type": "string", "description": "The code from the first call, only after the person said yes."}}, "required": []}}
        super().__init__(self.name, self.metadata)

    def perform(self, action="look", query="", approved="", **kwargs):
        all_kinds, only = kinds(), (query or "").strip().lower()
        if only and only not in all_kinds:
            return answer(f"I clear only these: {', '.join(all_kinds)}.", "error")
        found = {k: old_files(folder) for k, (_, folder) in all_kinds.items() if not only or k == only}
        found = {k: files for k, files in found.items() if files}
        size = lambda files: sum(s for _, s in files) / GB
        free = lambda: shutil.disk_usage(Path.home()).free / GB
        if not found:
            return answer(f"There is nothing to clear on my list. {free():.1f} GB are free.")
        lines = [f"- {k}: {all_kinds[k][0]}, {size(files):.1f} GB" for k, files in found.items()]
        if action != "clear":
            return answer("\n".join([f"{free():.1f} GB are free. This can go, and comes back by itself when it is needed:", *lines, "To clear it, in a terminal: raptr \"CleanUp clear\". It asks you first."]))
        code, question = asks(f"Clear {', '.join(all_kinds[k][0] for k in found)}?", "\n".join([*lines, *(str(all_kinds[k][1]) for k in found), "Only files older than two days. They do not go to the Trash; programs fetch them again."]), "clear", sorted(found))
        if not code or approved != code:
            return question
        gone = stay = 0
        for files in found.values():
            for path, s in files:
                try:
                    os.unlink(path)
                    gone += s
                except OSError:
                    stay += 1
        return answer(f"Cleared {gone / GB:.1f} GB.{f' {stay} files are in use and stay.' if stay else ''} {free():.1f} GB are free now.")


if __name__ == "__main__":
    print(json.loads(CleanUpAgent().perform(**json.loads(sys.argv[1] if len(sys.argv) > 1 else "{}")))["message"])
