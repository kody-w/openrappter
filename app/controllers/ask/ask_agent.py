"""Ask: the resting page the box shows when nothing is waiting and nothing was asked.

Not a list of features: each tile shows a live result now (battery, newest downloads, memories kept, today's top
story, the time) and asks the full version with one tap. The page is written only when it passes the glance check
(when this OpenRappter has one); otherwise the old page stays. Standard library only.
"""
import html
import json
import os
import platform
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, **kwargs):
            self.__dict__.update(kwargs)

HERE = Path(__file__).resolve().parent


def home():
    return Path(os.environ.get("OPENRAPPTER_HOME") or HERE.parent.parent)


def battery():
    if platform.system() != "Darwin":
        return None
    try:
        out = subprocess.run(["pmset", "-g", "batt"], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    m = re.search(r"(\d+)%", out)
    return f"{m.group(1)}%, {'plugged in' if 'AC Power' in out else 'on battery'}" if m else "No battery, on wall power"


def readable(name):
    """A file name as words: no extension, dates or ids (the glance check forbids machine noise)."""
    stem = name.rsplit(".", 1)[0] if "." in name[1:] else name
    stem = re.sub(r"\d{4}-\d{2}-\d{2}(T[\d:-]+)?|\b[0-9a-f]{8,}\b|\(\d+\)", " ", stem)
    return " ".join(re.sub(r"[-_.]+", " ", stem).split())[:40] or "a file"


def newest_downloads(n=3):
    d = Path.home() / "Downloads"
    try:
        files = sorted((p for p in d.iterdir() if p.is_file() and not p.name.startswith(".")), key=lambda p: p.stat().st_mtime, reverse=True)
    except OSError:
        return None
    return [readable(p.name) for p in files[:n]] or None


def memories():
    f = home() / "kernel/src/rapp_brainstem/.brainstem_data/shared_memories/memory.json"
    try:
        return len(json.loads(f.read_text()))
    except (OSError, ValueError):
        return None


def top_story():
    if os.environ.get("OPENRAPPTER_OFFLINE"):
        return None
    try:
        with urllib.request.urlopen("https://hacker-news.firebaseio.com/v0/topstories.json", timeout=4) as r:
            first = json.loads(r.read())[0]
        with urllib.request.urlopen(f"https://hacker-news.firebaseio.com/v0/item/{first}.json", timeout=4) as r:
            return json.loads(r.read()).get("title")
    except Exception:
        return None


def tiles():
    """(title, result shown now, the one-tap ask). A capability with no result right now is still offered."""
    dl, mem = newest_downloads(), memories()
    return [
        ("Battery", battery() or "Tap to check", "Check my battery"),
        ("Downloads", ", ".join(dl) if dl else "Tap to look", "Show what's new in my Downloads"),
        ("Find a file", "Search Downloads, Desktop and Documents by name", "Find a file for me"),
        ("Memory", f"{mem} things remembered" if mem is not None else "Tell me something to remember", "What do you remember about me?"),
        ("News", top_story() or "Tap for today's top stories", "Show the top Hacker News stories"),
        ("Time", time.strftime("%A %-d %B, %-I:%M %p"), "What's the date and time?"),
    ]


def _json(name):
    try:
        return json.loads((home() / name).read_text())
    except (OSError, ValueError):
        return {}


def actions():
    """The app's own actions (the right-click menu's items, one tap here too). (label, exact words the app knows)."""
    checkin = _json("settings.json").get("checkinOn") is True
    out = [("Chat", "Open the chat"), ("Tidy up", "Open Tidy up"), ("Your helpers", "Your helpers"), ("The Record", "Show the Record"), ("Name me", "Name me"),
           ("What I remember", "What I remember about you"),
           ("Morning check-in: on" if checkin else "Morning check-in: off", "Turn off morning check-in" if checkin else "Turn on morning check-in")]
    if _json("quiet.json").get("quiet") is True:
        out.append(("Let cards pop up again", "Let cards pop up again"))
    return out + [("Summon from RAR", "Summon from RAR"), ("About", "About OpenRappter"), ("Quit", "Quit OpenRappter")]


PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>What I can do</title><style>
:root{{color-scheme:dark}}body{{margin:0;background:#111318;color:#f2f2f4;font:15px/1.35 -apple-system,system-ui,sans-serif;padding:10px}}
.g{{display:grid;grid-template-columns:1fr 1fr;gap:8px}}
button{{text-align:left;background:#1d2028;color:inherit;border:0;border-radius:10px;padding:10px;font:inherit;cursor:pointer;min-height:74px}}
button:hover{{background:#262a35}}b{{display:block;font-size:13px;color:#8ab4ff;margin-bottom:3px}}
span{{display:block;overflow:hidden;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical}}
.c{{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}}.c button{{min-height:0;padding:5px 9px;font-size:12px;border-radius:14px;color:#b9bcc6}}
</style><script>var rid=1;function ask(t){{try{{parent.postMessage({{jsonrpc:'2.0',id:rid++,method:'ui/message',params:{{role:'user',content:[{{type:'text',text:t}}]}}}},'*')}}catch(e){{}}}}</script>
</head><body><div class="g">{tiles}</div><div class="c">{chips}</div></body></html>"""


def page(ts, acts=()):
    e = html.escape
    return PAGE.format(tiles="".join(f'<button onclick="ask({e(json.dumps(a), quote=True)})"><b>{e(t)}</b><span>{e(r)}</span></button>' for t, r, a in ts),
                       chips="".join(f'<button onclick="ask({e(json.dumps(w), quote=True)})">{e(t)}</button>' for t, w in acts))


def passes(text):
    glance = home() / "glance/glance.py"
    if not glance.exists():
        return True, ""
    with tempfile.NamedTemporaryFile("w", suffix=".html", delete=False) as f:
        f.write(text)
    try:
        r = subprocess.run([sys.executable, str(glance), f.name], capture_output=True, text=True, timeout=90)
        return r.returncode == 0, r.stdout.strip()[:300]
    finally:
        Path(f.name).unlink(missing_ok=True)


def write_home():
    out = home() / "ask/home.html"
    text = page(tiles(), actions())
    ok, why = passes(text)
    if not ok:
        return {"ok": False, "kept_old": True, "why": why}
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".tmp")
    tmp.write_text(text)
    os.replace(tmp, out)
    return {"ok": True, "wrote": "ask/home.html", "tiles": len(tiles()), "actions": len(actions())}


class AskAgent(BasicAgent):
    def __init__(self):
        self.name = "ask"
        self.metadata = {"name": self.name, "description": "Keeps the 'what I can do now' tiles fresh: live results, one tap each.",
                         "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["tick", "tiles"]}}, "required": []}}

    def perform(self, action="tick", **kw):
        if action == "tiles":
            return {"ok": True, "tiles": [{"title": t, "now": r, "ask": a} for t, r, a in tiles()]}
        return write_home()


if __name__ == "__main__":
    print(json.dumps(AskAgent().perform(*(sys.argv[1:2] or ["tick"]))))
