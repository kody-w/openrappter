"""PastTalks: "what did we say about the roof?" It looks through the talks this home has kept (src/transcript.rs).

Only its own talks: another raptr's are not here. A question that was private, and the answer to it, is never handed back
(gate.py says which), and neither is what the person asked to have forgotten.
"""
import datetime
import glob
import importlib.util
import json
import os
import re

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/past_talks_agent",
    "version": "1.0.0",
    "display_name": "Past Talks",
    "description": "Finds what was said in earlier talks, and when.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}

WINDOW = ("openrappter-app", "window-openrappter-app")  # Its talk, and the same one as the gateway keeps it.

def folders(home):
    """Where the talks of this home lie: the person's own in OpenRappter's folder, and what stayed on this computer beside
    the gateway in one apart (src/transcript.rs, `mine`); another raptr's in one of its own."""
    mind = os.path.dirname(os.path.dirname(home))
    try:
        with open(os.path.join(mind, "me.guid"), encoding="utf-8") as f:
            me = f.read().strip()
    except OSError:
        me = ""
    here = os.path.basename(home)
    def talks(who):
        return os.path.join(mind, "synapse", "talks", who, "transcripts")
    return [os.path.join(os.path.dirname(mind), "transcripts"), talks("private")] if here == me else [talks(here)]


def gate(home):
    spec = importlib.util.spec_from_file_location("rappter_gate_for_talks", os.path.join(os.path.dirname(os.path.dirname(home)), "gate.py"))
    rules = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(rules)
    return rules


def local(stamp):
    try:
        return datetime.datetime.fromisoformat(str(stamp).replace("Z", "+00:00")).astimezone()
    except ValueError:
        return None


def pairs(places, rules):
    """Every question with its answer, the private ones left out: (when, asked, answered, in the window, which talk)."""
    out, seen, kept_back = [], set(), 0
    for path in sorted(p for where in places for p in glob.glob(os.path.join(where, "*.json"))):
        try:
            with open(path, encoding="utf-8") as f:
                turns = json.load(f).get("turns") or []
        except (OSError, ValueError, AttributeError):
            continue
        turns = [t for t in turns if isinstance(t, dict) and isinstance(t.get("content"), str)]
        private = rules.Gate().turns([{"role": t.get("role"), "content": t["content"]} for t in turns])
        asked = None
        for i, t in enumerate(turns):
            if t.get("role") == "user":
                asked = (t, private.get(i))
                continue
            q, why = asked or ({}, None)
            asked = None
            key = (t.get("timestamp"), q.get("content"), t["content"][:200])
            if key in seen:   # a very long talk is put away and goes on with its last turns
                continue
            seen.add(key)
            both = q.get("content", "") + "\n" + t["content"]
            if why or rules.HEALTH.search(both) or rules.said_so(both) or rules.hidden(both):
                kept_back += 1
                continue
            when = local(t.get("timestamp"))
            if when:
                out.append((when, q.get("content", ""), t["content"], os.path.basename(path).startswith(WINDOW), path))
    return sorted(out, key=lambda p: p[0]), kept_back


def forgotten(home):
    out = []
    for path in glob.glob(os.path.join(home, "memory", "**", "forgotten.json"), recursive=True):
        try:
            with open(path, encoding="utf-8") as f:
                out += [(local(e.get("when")), set(e.get("marks") or [])) for e in json.load(f).values() if isinstance(e, dict)]
        except (OSError, ValueError, AttributeError):
            pass
    return [(w, m) for w, m in out if w and m]


def cut(text, find, most, roots):
    """The part of it where the words stand."""
    text = " ".join(text.split())
    if len(text) <= most:
        return text
    at = min([m.start() for m in re.finditer(r"[^\W_]+", text) if set(roots(m.group())) & find] or [0])
    a = max(0, at - most // 3)
    return ("… " if a else "") + text[a:a + most].strip() + (" …" if a + most < len(text) else "")


class PastTalksAgent(BasicAgent):
    def __init__(self):
        self.name = "PastTalks"
        self.metadata = {
            "name": self.name,
            "description": (
                "Look through your earlier talks with this person, when they ask what you two said, found or decided before ('did we talk about the roof?', "
                "'what was that recipe last week?') and it does not stand in this talk or in your memories. It gives back what was said, with the day. "
                "Tell them the day. When it finds nothing, say so; never guess what was said."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "find": {"type": "string", "description": "The words it was about, also others for the same: 'roof gutter shingles'. Leave it out to see what a day was about."},
                    "from": {"type": "string", "description": "The first day, like 2027-05-15, when they say when it was."},
                    "to": {"type": "string", "description": "The last day."},
                },
                "required": [],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        home = os.getcwd()
        try:
            rules = gate(home)
        except Exception:
            return json.dumps({"status": "error", "message": "I can't look through the talks just now."})
        roots, marks = rules.roots, rules.marks
        all_, private = pairs(folders(home), rules)
        gone = forgotten(home)

        def is_gone(when, asked, answered):
            has = None
            for since, words in gone:
                if when <= since + datetime.timedelta(minutes=2):   # the answer that says what was forgotten, too
                    has = has or set(marks(asked + " " + answered))
                    if len(words & has) >= max(1, round(0.7 * len(words))):
                        return True
            return False
        all_ = [p for p in all_ if not is_gone(*p[:3])]
        days = {}
        for k in ("from", "to"):
            try:
                days[k] = datetime.date.fromisoformat(str(kwargs.get(k) or "").strip()[:10])
            except ValueError:
                pass
        if days:
            all_ = [p for p in all_ if days.get("from", datetime.date.min) <= p[0].date() <= days.get("to", datetime.date.max)]
        find = set(roots(kwargs.get("find") or ""))
        mine = [p for p in all_ if p[3]] or all_   # the window first; what other programs asked only when it has nothing
        if not find:
            if not days:
                return json.dumps({"status": "error", "message": "Say what it was about, or which days."})
            got = [{"when": w.strftime("%A, %Y-%m-%d %H:%M"), "they": cut(q, find, 200, roots), "you": cut(a, find, 160, roots)} for w, q, a, *_ in mine[-25:]]
        else:
            def best(some):
                has = [(p, roots(p[1]), roots(p[2])) for p in some]
                often = {f: sum(f in q or f in a for _, q, a in has) for f in find}
                score = lambda q, a: sum((2 if f in q else 1) * (1 + 3 / often[f]) for f in find if f in q or f in a)
                return sorted([(score(q, a), p) for p, q, a in has if find & (set(q) | set(a))], key=lambda x: (-x[0], -x[1][0].timestamp()))[:6]
            hits = best(mine) or best(all_)
            hits = sorted((p for _, p in hits), key=lambda p: p[0])
            got = []
            for p in hits:
                got.append({"when": p[0].strftime("%A, %Y-%m-%d %H:%M"), "they": cut(p[1], find, 400, roots), "you": cut(p[2], find, 700, roots)})
                # What they said to that often holds what became of it: "OK, I'll take them."
                n = next((n for n in all_ if n[4] == p[4] and p[0] < n[0] <= p[0] + datetime.timedelta(minutes=30)), None)
                if n and n not in hits:
                    got[-1]["next they said"] = cut(n[1], find, 200, roots)
        said = {"status": "success", "found": got}
        if not got:
            said["note"] = "Nothing about that stands in the talks that were kept" + (", which go back to %s." % min(p[0] for p in all_).date().isoformat() if all_ and not days else ".")
        if private:
            said["left out"] = "Private talks are not looked through here. Only when nothing was found, tell them so."
        return json.dumps(said, ensure_ascii=False)
