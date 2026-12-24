"""memory_keeper_agent.py: keeps a room's notes. Remember, recall, and import existing notes (plain markdown or JSON).

Standard library only. Notes live in <home>/memory/pack_notes.json, where <home> is the room the call runs in
(Synapse runs each call with the room's folder as the working folder).
"""
import datetime
import glob
import hashlib
import json
import os
import re

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/memory_keeper_agent",
    "version": "1.0.0",
    "display_name": "Memory Keeper",
    "description": "Remembers notes for this room, recalls them by topic, and imports existing markdown or JSON notes.",
    "author": "OpenRappter",
    "category": "memory",
    "tags": ["memory", "notes", "import"],
    "requires_env": [],
    "example_call": "Remember that the release goes out on Fridays.",
}

STOP = set("a an the and or but if of to in on at for with from by is are was were be been it this that these those "
           "i you we they he she my your our their me us them do does did not no so as what when where who how why "
           "can could should would will just about into than then there here have has had".split())


def words(text):
    return [w for w in re.findall(r"[a-z0-9][a-z0-9'_-]*", text.lower()) if w not in STOP]


def notes_path(home):
    return os.path.join(home or os.getcwd(), "memory", "pack_notes.json")


def load(home):
    try:
        with open(notes_path(home), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return []


def save(home, notes):
    p = notes_path(home)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(notes, f, indent=1, ensure_ascii=False)
    os.replace(tmp, p)


def add(notes, text, source="chat", tags=None):
    text = " ".join(str(text).split())
    if not text:
        return False
    nid = hashlib.sha256(text.lower().encode("utf-8")).hexdigest()[:12]
    if any(n["id"] == nid for n in notes):
        return False
    notes.append({"id": nid, "text": text, "source": source, "tags": list(tags or []),
                  "ts": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")})
    return True


def chunks_from_markdown(text, per_line=False):
    """One note per paragraph or list item; a heading is kept as the note's tag. per_line (plain .txt files): every
    non-blank line is its own note, since a to-do or errands list has no bullets or blank lines between items."""
    out, heading, para = [], "", []

    def flush():
        if para:
            out.append((" ".join(para), heading))
            para.clear()
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("#"):
            flush()
            heading = s.lstrip("#").strip()
        elif not s:
            flush()
        elif re.match(r"^([-*+]|\d+[.)])\s+", s):
            flush()
            para.append(re.sub(r"^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?", "", s))
            flush()
        else:
            para.append(s)
            if per_line:
                flush()
    flush()
    return out


def chunks_from_json(data, tag=""):
    if isinstance(data, str):
        return [(data, tag)]
    if isinstance(data, list):
        return [c for item in data for c in chunks_from_json(item, tag)]
    if isinstance(data, dict):
        for key in ("text", "content", "note", "body", "value"):
            if isinstance(data.get(key), str):
                return [(data[key], str(data.get("title") or data.get("tag") or tag))]
        return [c for k, v in data.items() for c in chunks_from_json(v if not isinstance(v, (int, float, bool)) else f"{k}: {v}", str(k))]
    return []


def import_path(home, path):
    """Imports .md, .markdown, .txt and .json files (one file or a folder, recursively). Nothing else is read."""
    path = os.path.expanduser(path)
    files = [path] if os.path.isfile(path) else sorted(
        f for ext in ("md", "markdown", "txt", "json") for f in glob.glob(os.path.join(path, "**", "*." + ext), recursive=True))
    notes, added, skipped = load(home), 0, []
    for f in files:
        try:
            with open(f, encoding="utf-8") as fh:
                text = fh.read()
            chunks = chunks_from_json(json.loads(text)) if f.endswith(".json") else chunks_from_markdown(text, per_line=f.lower().endswith(".txt"))
        except (OSError, ValueError, UnicodeDecodeError) as e:
            skipped.append({"file": f, "why": type(e).__name__})
            continue
        for body, tag in chunks:
            added += add(notes, body, source=os.path.basename(f), tags=[tag] if tag else [])
    save(home, notes)
    return {"imported_files": len(files) - len(skipped), "added_notes": added, "total_notes": len(notes), "skipped": skipped}


def recall(home, query, limit=5):
    q = set(words(query))
    scored = []
    for n in load(home):
        w = set(words(n["text"] + " " + " ".join(n.get("tags", []))))
        hit = len(q & w)
        if hit:
            scored.append((hit / (len(q) or 1), n))
    scored.sort(key=lambda s: -s[0])
    return [dict(n, score=round(s, 2)) for s, n in scored[:limit]]


class MemoryKeeperAgent(BasicAgent):
    def __init__(self):
        self.name = "MemoryKeeper"
        self.metadata = {
            "name": self.name,
            "description": ("Keeps this room's notes. action=remember stores text; action=recall finds notes about a "
                            "query; action=import reads a markdown/JSON file or folder of notes; action=list shows all."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["remember", "recall", "import", "list"]},
                "text": {"type": "string", "description": "What to remember."},
                "query": {"type": "string", "description": "What to recall."},
                "path": {"type": "string", "description": "File or folder of .md/.txt/.json notes to import."},
                "tags": {"type": "array", "items": {"type": "string"}}},
                "required": ["action"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="recall", text="", query="", path="", tags=None, home=None, **kwargs):
        try:
            if action == "remember":
                notes = load(home)
                fresh = add(notes, text, tags=tags)
                save(home, notes)
                result = {"remembered": fresh, "total_notes": len(notes)}
            elif action == "import":
                result = import_path(home, path)
            elif action == "list":
                result = {"notes": load(home)}
            else:
                result = {"query": query, "found": recall(home, query or text)}
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
