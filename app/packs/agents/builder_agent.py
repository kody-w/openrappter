"""builder_agent.py: writes and edits files inside one workspace folder, and keeps a log of what it changed.

It never claims its work is right; that is the Checker's job. Standard library only.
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
    "name": "@openrappter/builder_agent",
    "version": "1.0.0",
    "display_name": "Builder",
    "description": "Writes or edits files in one workspace folder and logs each change; the Checker verifies the work.",
    "author": "OpenRappter",
    "category": "development",
    "tags": ["code", "build"],
    "requires_env": [],
    "example_call": "Write slug.py in my project folder.",
}


def inside(workspace, rel):
    root = os.path.realpath(os.path.expanduser(workspace))
    full = os.path.realpath(os.path.join(root, rel))
    if full != root and not full.startswith(root + os.sep):
        raise ValueError(f"{rel!r} is outside the workspace")
    return full


def log(home, entry):
    p = os.path.join(home or os.getcwd(), "memory", "builder_log.json")
    os.makedirs(os.path.dirname(p), exist_ok=True)
    try:
        with open(p, encoding="utf-8") as f:
            items = json.load(f)
    except (OSError, ValueError):
        items = []
    entry["ts"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    items.append(entry)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(items, f, indent=1)


def sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]


class BuilderAgent(BasicAgent):
    def __init__(self):
        self.name = "Builder"
        self.metadata = {
            "name": self.name,
            "description": ("Changes files in a workspace. action=write with files={path: content}; action=edit with "
                            "path, find and replace (find must occur exactly once). Logs every change. Ask the Checker "
                            "to verify; never say the work is done before it does."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["write", "edit"]},
                "workspace": {"type": "string"},
                "files": {"type": "object", "description": "path -> full content (write)."},
                "path": {"type": "string"}, "find": {"type": "string"}, "replace": {"type": "string"},
                "note": {"type": "string", "description": "Why this change."}},
                "required": ["action", "workspace"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="write", workspace=".", files=None, path="", find="", replace="", note="", home=None, **kwargs):
        try:
            changed = []
            if action == "edit":
                full = inside(workspace, path)
                with open(full, encoding="utf-8") as f:
                    text = f.read()
                if text.count(find) != 1:
                    raise ValueError(f"'find' occurs {text.count(find)} times in {path}; it must occur once")
                text = text.replace(find, replace)
                with open(full, "w", encoding="utf-8") as f:
                    f.write(text)
                changed.append({"path": path, "sha": sha(text)})
            else:
                if not files:
                    raise ValueError("nothing to write: pass files={path: content}")
                for rel, content in files.items():
                    full = inside(workspace, rel)
                    os.makedirs(os.path.dirname(full), exist_ok=True)
                    with open(full, "w", encoding="utf-8") as f:
                        f.write(content)
                    changed.append({"path": rel, "sha": sha(content)})
            log(home, {"action": action, "workspace": os.path.abspath(os.path.expanduser(workspace)), "changed": changed, "note": note})
            result = {"changed": changed, "note": note, "status": "written, not yet verified"}
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result)
