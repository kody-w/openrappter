"""tidy_agent.py: file the loose things in one folder into dated, typed folders inside that same folder.

Lessons paid for by Homebrew, GNU Stow and etckeeper: a receipt is written for every run and updated after every
single move, one undo reverses exactly what the receipt says, and nothing is ever deleted or replaced.
Standard library only.
"""
import datetime
import hashlib
import json
import os
import re
import time

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/tidy_agent",
    "version": "1.0.0",
    "display_name": "Tidy",
    "description": "Files a folder's loose things into dated, typed folders, with a receipt and one-step undo.",
    "tags": ["files", "tidy"],
    "requires_env": [],
    "example_call": "Tidy my Downloads folder.",
}

KINDS = {
    "Documents": "pdf doc docx txt md rtf pages odt epub",
    "Spreadsheets": "xls xlsx csv numbers ods tsv",
    "Slides": "ppt pptx key odp",
    "Pictures": "jpg jpeg png gif heic webp svg tiff bmp raw",
    "Movies": "mp4 mov m4v avi mkv webm",
    "Music": "mp3 m4a wav aac flac aiff ogg",
    "Archives": "zip tar gz tgz bz2 xz 7z rar",
    "Installers": "dmg pkg exe msi app iso",
    "Code": "py js ts rs swift json html css sh ipynb yaml yml toml xml",
}
KIND_OF = {ext: kind for kind, exts in KINDS.items() for ext in exts.split()}
UNFINISHED = (".crdownload", ".part", ".download", ".partial", ".tmp")
MONTH = re.compile(r"^\d{4}-\d{2}$")


def kind_of(name):
    return KIND_OF.get(os.path.splitext(name)[1].lower().lstrip("."), "Other")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def free_name(path):
    if not os.path.exists(path):
        return path
    stem, ext = os.path.splitext(path)
    n = 2
    while os.path.exists("%s (%d)%s" % (stem, n, ext)):
        n += 1
    return "%s (%d)%s" % (stem, n, ext)


def save(receipt, path):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(receipt, f, indent=1)
    os.replace(tmp, path)


def tidy(folder, receipts=None, min_age_minutes=10):
    folder = os.path.abspath(os.path.expanduser(folder))
    if not os.path.isdir(folder):
        return {"ok": False, "line": "There is no folder at %s." % folder}
    receipts = os.path.abspath(os.path.expanduser(receipts or os.path.join(folder, ".tidy-receipts")))
    os.makedirs(receipts, exist_ok=True)
    now = time.time()
    loose = []
    for name in sorted(os.listdir(folder)):
        p = os.path.join(folder, name)
        if name.startswith(".") or name.lower().endswith(UNFINISHED) or not os.path.isfile(p) or os.path.islink(p):
            continue
        if now - os.path.getmtime(p) < float(min_age_minutes) * 60:
            continue  # maybe still being written
        loose.append(name)
    made = datetime.datetime.now().strftime("%Y-%m-%dT%H-%M-%S")
    path = os.path.join(receipts, "tidy-%s.json" % made)
    path = free_name(path)
    receipt = {"folder": folder, "made": made, "moves": [], "made_folders": [], "undone": None}
    save(receipt, path)  # the receipt exists before the first move
    for name in loose:
        src = os.path.join(folder, name)
        month = datetime.datetime.fromtimestamp(os.path.getmtime(src)).strftime("%Y-%m")
        dest_dir = os.path.join(folder, month, kind_of(name))
        for d in (os.path.join(folder, month), dest_dir):
            if not os.path.isdir(d):
                os.makedirs(d)
                receipt["made_folders"].append(d)
        dest = free_name(os.path.join(dest_dir, name))
        digest, size = sha256(src), os.path.getsize(src)
        os.rename(src, dest)
        receipt["moves"].append({"from": src, "to": dest, "size": size, "sha256": digest})
        save(receipt, path)  # one line per change, written as it happens
    n = len(receipt["moves"])
    return {"ok": True, "filed": n, "folder": folder, "receipt": path,
            "line": "Filed %d thing%s in %s" % (n, "" if n == 1 else "s", os.path.basename(folder) or folder)}


def undo(receipt_path):
    receipt_path = os.path.abspath(os.path.expanduser(receipt_path))
    with open(receipt_path, encoding="utf-8") as f:
        receipt = json.load(f)
    if receipt.get("undone"):
        return {"ok": True, "put_back": 0, "line": "That was already put back."}
    back, stuck = 0, []
    for move in reversed(receipt["moves"]):
        src, dest = move["from"], move["to"]
        if os.path.exists(src) or not os.path.isfile(dest) or sha256(dest) != move["sha256"]:
            stuck.append(dest)  # changed since: leave it where it is, never overwrite
            continue
        os.rename(dest, src)
        back += 1
    for d in reversed(receipt.get("made_folders", [])):
        try:
            os.rmdir(d)  # only if empty; nothing is deleted
        except OSError:
            pass
    receipt["undone"] = datetime.datetime.now().isoformat(timespec="seconds")
    receipt["stuck"] = stuck
    save(receipt, receipt_path)
    line = "Put back %d thing%s." % (back, "" if back == 1 else "s")
    if stuck:
        line += " %d changed since and stayed where they are." % len(stuck)
    return {"ok": not stuck, "put_back": back, "stuck": stuck, "line": line}


class TidyAgent(BasicAgent):
    def __init__(self):
        self.name = "Tidy"
        self.metadata = {
            "name": self.name,
            "description": (
                "Tidy one folder: action=tidy moves its loose files into dated, typed folders inside it "
                "(2026-12/Documents, 2026-12/Pictures...) and writes a receipt; action=undo with the receipt path "
                "puts every file back exactly. Never deletes anything."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["tidy", "undo"]},
                    "folder": {"type": "string", "description": "For tidy: the folder, e.g. ~/Downloads."},
                    "receipt": {"type": "string", "description": "For undo: the receipt file a tidy wrote."},
                    "receipts": {"type": "string", "description": "Optional: where tidy keeps receipts."},
                    "min_age_minutes": {"type": "number", "description": "Skip files changed more recently."},
                },
                "required": ["action"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="tidy", folder="~/Downloads", receipt="", receipts=None, min_age_minutes=10, **kwargs):
        try:
            result = undo(receipt) if action == "undo" else tidy(folder, receipts, min_age_minutes)
        except Exception as e:
            result = {"ok": False, "line": "I stopped: %s" % e}
        return json.dumps(result)
