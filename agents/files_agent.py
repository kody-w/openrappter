"""files_agent.py: read a file's words (text, PDF, Word, web page), write a new file, list a folder.

Writing never replaces a file that is there: a new name is chosen instead ("summary (2).md").
Standard library only; PDFs use pdftotext when present, else the Mac's own PDF reader.
"""
import json
import os
import subprocess

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/files_agent",
    "version": "1.0.0",
    "display_name": "Files",
    "description": "Read a file's words, write a new file, or list a folder.",
    "tags": ["files", "errands"],
    "requires_env": [],
    "example_call": "Make a one-page summary of ~/Downloads/report.pdf and put it on my desktop.",
}

LIMIT = 60000


def _pdf_words(path):
    for cmd in (["pdftotext", "-layout", path, "-"], ["/opt/homebrew/bin/pdftotext", "-layout", path, "-"]):
        try:
            out = subprocess.run(cmd, capture_output=True, timeout=60)
            if out.returncode == 0 and out.stdout.strip():
                return out.stdout.decode("utf-8", "replace")
        except Exception:
            pass
    script = ("ObjC.import('PDFKit'); var d = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(%s));"
              " d ? ObjC.unwrap(d.string) : ''") % json.dumps(path)
    try:
        out = subprocess.run(["osascript", "-l", "JavaScript", "-e", script], capture_output=True, timeout=60)
        return out.stdout.decode("utf-8", "replace")
    except Exception:
        return ""


def read_words(path):
    ext = os.path.splitext(path)[1].lower()
    if ext == ".pdf":
        return _pdf_words(path)
    if ext in (".docx", ".doc", ".rtf", ".rtfd", ".odt", ".html", ".htm", ".webarchive", ".pages"):
        try:
            out = subprocess.run(["textutil", "-convert", "txt", "-stdout", path], capture_output=True, timeout=60)
            if out.returncode == 0:
                return out.stdout.decode("utf-8", "replace")
        except Exception:
            pass
    with open(path, "rb") as f:
        return f.read(LIMIT * 4).decode("utf-8", "replace")


def free_name(path):
    if not os.path.exists(path):
        return path
    stem, ext = os.path.splitext(path)
    n = 2
    while os.path.exists("%s (%d)%s" % (stem, n, ext)):
        n += 1
    return "%s (%d)%s" % (stem, n, ext)


class FilesAgent(BasicAgent):
    def __init__(self):
        self.name = "Files"
        self.metadata = {
            "name": self.name,
            "description": (
                "Work with files on this computer. action=read returns the words in a file (text, Markdown, PDF, "
                "Word, web page). action=write saves content as a NEW file (never replaces one; says the path it "
                "saved). action=list lists a folder. Paths may start with ~. Use for errands like summarising a "
                "document into a new file."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["read", "write", "list"]},
                    "path": {"type": "string", "description": "The file or folder."},
                    "content": {"type": "string", "description": "For write: the whole text to save."},
                },
                "required": ["action", "path"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="read", path="", content="", **kwargs):
        path = os.path.abspath(os.path.expanduser(path or ""))
        if not path or path == os.path.abspath(""):
            return "Say which file or folder."
        if action == "list":
            if not os.path.isdir(path):
                return "There is no folder at %s." % path
            return "\n".join(sorted(n for n in os.listdir(path) if not n.startswith(".")))
        if action == "write":
            parent = os.path.dirname(path)
            if not os.path.isdir(parent):
                os.makedirs(parent, exist_ok=True)
            target = free_name(path)
            with open(target, "x", encoding="utf-8") as f:
                f.write(content or "")
            return "Saved: %s" % target
        if not os.path.isfile(path):
            return "There is no file at %s." % path
        words = read_words(path)
        if not words.strip():
            return "I could not find any words in %s." % path
        return words[:LIMIT]
