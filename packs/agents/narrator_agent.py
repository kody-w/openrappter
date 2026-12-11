"""narrator_agent.py: gives each character in a script its own voice and timing.

Voices are picked from what this computer has (macOS `say -v ?` when present) and always include a browser
fallback (a pitch/rate pair for the Web Speech API), so the clip can speak anywhere. Each line gets a duration
from its length so captions and cuts line up. Optional: action=render writes one audio file per line with the
system voice (macOS only). Standard library only.
"""
import json
import os
import re
import shutil
import subprocess

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/narrator_agent",
    "version": "1.0.0",
    "display_name": "Narrator",
    "description": "Gives each character a distinct voice (system or browser) and times every line.",
    "author": "OpenRappter",
    "category": "content",
    "tags": ["content", "voice", "audio"],
    "requires_env": [],
    "example_call": "Cast voices for this script.",
}

PREFERRED = ["Samantha", "Daniel", "Karen", "Moira", "Fred", "Tessa", "Rishi", "Alex", "Victoria", "Tom"]
BROWSER = [(1.0, 1.0), (0.8, 1.05), (1.3, 1.0), (0.9, 0.9), (1.15, 1.1), (0.7, 0.95), (1.05, 1.15)]
NOVELTY = {"Albert", "Bad News", "Bahh", "Bells", "Boing", "Bubbles", "Cellos", "Good News", "Jester", "Organ",
           "Superstar", "Trinoids", "Whisper", "Wobble", "Zarvox", "Junior", "Ralph", "Kathy", "Grandma", "Grandpa"}
WPS = 2.6  # spoken words per second


def system_voices():
    if not shutil.which("say"):
        return []
    try:
        out = subprocess.run(["say", "-v", "?"], capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    names = [m[1].strip() for m in (re.match(r"^(.+?)\s{2,}en[_-]", l) for l in out.splitlines()) if m]
    return [n for n in names if n not in NOVELTY and "(" not in n]


def cast(script, available=None):
    available = system_voices() if available is None else available
    ordered = [v for v in PREFERRED if v in available] + [v for v in available if v not in PREFERRED]
    voices = {}
    for i, who in enumerate(script.get("cast", [])):
        pitch, rate = BROWSER[i % len(BROWSER)]
        voices[who] = {"system": ordered[i % len(ordered)] if ordered else None, "pitch": pitch, "rate": rate}
    t, timed = 0.0, []
    for line in script.get("lines", []):
        rate = voices.get(line["who"], {}).get("rate", 1.0)
        d = round(max(1.2, len(line["text"].split()) / (WPS * rate)) + 0.3, 2)
        timed.append(dict(line, start=round(t, 2), dur=d))
        t += d
    return {"voices": voices, "lines": timed, "seconds": round(t, 2)}


def render(timed, out_dir):
    if not shutil.which("say"):
        return {"rendered": 0, "why": "no system voice command on this computer; the browser voices still work"}
    os.makedirs(out_dir, exist_ok=True)
    files = []
    for i, l in enumerate(timed["lines"]):
        f = os.path.join(out_dir, f"{i:02d}.aiff")
        v = timed["voices"].get(l["who"], {}).get("system")
        subprocess.run(["say"] + (["-v", v] if v else []) + ["-o", f, l["text"]], check=True, timeout=60)
        files.append(f)
    return {"rendered": len(files), "files": files}


class NarratorAgent(BasicAgent):
    def __init__(self):
        self.name = "Narrator"
        self.metadata = {
            "name": self.name,
            "description": ("action=cast gives each character in a script a distinct voice and times each line; "
                            "action=render writes one audio file per line with the system voice (macOS)."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["cast", "render"]},
                "script": {"type": "object"}, "timed": {"type": "object"}, "out_dir": {"type": "string"}},
                "required": ["action"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="cast", script=None, timed=None, out_dir="audio", home=None, **kwargs):
        try:
            script, timed = [json.loads(x) if isinstance(x, str) else x for x in (script, timed)]
            result = render(timed, out_dir) if action == "render" else cast(script or {})
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
