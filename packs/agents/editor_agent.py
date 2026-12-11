"""editor_agent.py: cuts a timed script into a 30-second vertical clip and a longer horizontal cut, with captions.

Exports, never uploads: for each cut it writes a self-contained HTML player (speaks each line in that character's
voice with the browser's speech, shows big captions, labelled AI-generated), plus .srt and .vtt caption files.
Open the HTML and screen-record it, or post the captions with your own recording. Standard library only.
"""
import html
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
    "name": "@openrappter/editor_agent",
    "version": "1.0.0",
    "display_name": "Editor",
    "description": "Cuts a 30-second vertical clip and a longer horizontal cut with captions; exports files, never uploads.",
    "author": "OpenRappter",
    "category": "content",
    "tags": ["content", "video", "captions"],
    "requires_env": [],
    "example_call": "Cut a 30-second vertical clip from this script.",
}

CUTS = {"vertical": {"w": 1080, "h": 1920, "max": 30.0}, "horizontal": {"w": 1920, "h": 1080, "max": 300.0}}
COLORS = ["#ffd166", "#06d6a0", "#ef476f", "#118ab2", "#f78c6b", "#c77dff", "#8ecae6", "#b5e48c"]


def pick(lines, limit):
    """Keep the open, every clash/catch, and the close; then fill with the rest in order while it fits."""
    if sum(l["dur"] for l in lines) <= limit:
        return list(lines)
    must = {0, len(lines) - 1} | {i for i, l in enumerate(lines) if l.get("beat") in ("clash", "catch")}
    keep, used = set(), 0.0
    for i in sorted(must, key=lambda i: (i not in (0, len(lines) - 1), i)):
        if used + lines[i]["dur"] <= limit:
            keep.add(i)
            used += lines[i]["dur"]
    for i, l in enumerate(lines):
        if i not in keep and used + l["dur"] <= limit:
            keep.add(i)
            used += l["dur"]
    return [lines[i] for i in sorted(keep)]


def retime(lines):
    t, out = 0.0, []
    for l in lines:
        out.append(dict(l, start=round(t, 2)))
        t += l["dur"]
    return out, round(t, 2)


def stamp(s, sep):
    ms = int(round(s * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d}{sep}{ms % 1000:03d}"


def captions(lines, label, vtt=False):
    sep = "." if vtt else ","
    out = ["WEBVTT", ""] if vtt else []
    for i, l in enumerate(lines, 1):
        text = f"{l['who']}: {l['text']}"
        if i == 1:
            text = f"[{label}] " + text
        out += ([] if vtt else [str(i)]) + [f"{stamp(l['start'], sep)} --> {stamp(l['start'] + l['dur'], sep)}", text, ""]
    return "\n".join(out)


def player(title, lines, voices, cut, label):
    c = CUTS[cut]
    color = {who: COLORS[i % len(COLORS)] for i, who in enumerate(voices)}
    data = json.dumps({"lines": lines, "voices": voices, "color": color})
    return f"""<!doctype html><meta charset="utf-8"><title>{html.escape(title)} ({cut})</title>
<style>body{{margin:0;background:#111;display:grid;place-items:center;height:100vh;font:600 20px system-ui}}
#f{{aspect-ratio:{c['w']}/{c['h']};height:min(100vh,{'100vw*16/9' if cut == 'vertical' else '100vw*9/16'});max-width:100vw;background:#1b1b2f;color:#fff;position:relative;overflow:hidden}}
#who{{position:absolute;top:12%;width:100%;text-align:center;font-size:2.2em}}#cap{{position:absolute;bottom:18%;left:6%;right:6%;text-align:center;font-size:1.5em;line-height:1.3}}
#lab{{position:absolute;top:2%;right:3%;font-size:.8em;opacity:.8;border:1px solid #fff;padding:.2em .5em;border-radius:.4em}}button{{position:absolute;inset:0;margin:auto;width:8em;height:3em;font-size:1em}}</style>
<div id="f"><div id="lab">{html.escape(label)}</div><div id="who"></div><div id="cap">{html.escape(title)}</div><button id="go">Play</button></div>
<script>const D={data};const who=document.getElementById('who'),cap=document.getElementById('cap');
function voiceFor(n){{const v=D.voices[n]||{{}};const all=speechSynthesis.getVoices();return [all.find(x=>x.name===v.system)||null,v.pitch||1,v.rate||1]}}
function show(l){{who.textContent=l.who;who.style.color=D.color[l.who]||'#fff';cap.textContent=l.text}}
document.getElementById('go').onclick=e=>{{e.target.remove();let i=0;const next=()=>{{if(i>=D.lines.length){{who.textContent='';cap.textContent='{html.escape(label)}';return}}
const l=D.lines[i++];show(l);if(!('speechSynthesis' in window)){{setTimeout(next,l.dur*1000);return}}
const u=new SpeechSynthesisUtterance(l.text);const[v,p,r]=voiceFor(l.who);if(v)u.voice=v;u.pitch=p;u.rate=r;u.onend=next;speechSynthesis.speak(u)}};next()}};</script>
"""


def edit(timed, out_dir, title="My AIs, at work", label="AI-generated", long=None):
    """timed: the story (30 s vertical). long: the whole timeline for the horizontal cut (defaults to timed)."""
    os.makedirs(out_dir, exist_ok=True)
    files, cuts = [], {}
    for cut, spec in CUTS.items():
        src = (long or timed) if cut == "horizontal" else timed
        lines, secs = retime(pick(src["lines"], spec["max"]))
        base = os.path.join(out_dir, f"clip-{cut}")
        for ext, body in ((".html", player(title, lines, timed["voices"], cut, label)),
                          (".srt", captions(lines, label)), (".vtt", captions(lines, label, vtt=True))):
            with open(base + ext, "w", encoding="utf-8") as f:
                f.write(body)
            files.append(base + ext)
        cuts[cut] = {"seconds": secs, "lines": len(lines), "size": f"{spec['w']}x{spec['h']}", "player": base + ".html"}
    with open(os.path.join(out_dir, "script.json"), "w", encoding="utf-8") as f:
        json.dump({"title": title, "label": label, "lines": timed["lines"], "voices": timed["voices"]}, f, indent=1)
    files.append(os.path.join(out_dir, "script.json"))
    return {"cuts": cuts, "files": files, "uploaded": False}


class EditorAgent(BasicAgent):
    def __init__(self):
        self.name = "Editor"
        self.metadata = {
            "name": self.name,
            "description": ("Cuts the Narrator's timed script into a 30 s vertical (1080x1920) and a horizontal "
                            "(1920x1080, up to 5 min) cut. Writes HTML players and .srt/.vtt captions to out_dir. "
                            "Exports only; never uploads anything."),
            "parameters": {"type": "object", "properties": {
                "timed": {"type": "object"}, "long": {"type": "object", "description": "Timed full timeline for the long cut."},
                "out_dir": {"type": "string"}, "title": {"type": "string"}},
                "required": ["timed", "out_dir"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, timed=None, out_dir="export", title="My AIs, at work", long=None, home=None, **kwargs):
        try:
            timed, long = [json.loads(x) if isinstance(x, str) else x for x in (timed, long)]
            if not (timed or {}).get("lines"):
                raise ValueError("nothing to cut: pass the Narrator's timed script")
            result = edit(timed, out_dir, title, long=long)
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
