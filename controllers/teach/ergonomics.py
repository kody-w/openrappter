"""Ergonomics: checks that what OpenRappter says is about 80% of the way to ASD-STE100. Standard library only."""
import json, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
PASSIVE = re.compile(r"\b(is|are|was|were|be|been|being)\s+(\w+ed|done|made|given|taken|seen|known|shown|sent|kept|set|found)\b", re.I)
LONG_WORDS = {"utilize": "use", "facilitate": "help", "commence": "start", "terminate": "stop", "approximately": "about",
              "subsequently": "then", "additional": "more", "sufficient": "enough", "initiate": "start", "prior to": "before",
              "in order to": "to", "leverage": "use", "functionality": "feature"}
TERM = re.compile(r"\b([A-Z]{2,}[a-z]?|[a-z]+_[a-z_]+)\b")
DEFINED = re.compile(r"\(([^)]{3,})\)|\bmeans\b|\bis a\b|\bis an\b|\bthat is\b", re.I)
# A raw app ID (reverse-DNS, like "com.apple.Something") means nothing to people: always a fail.
RAW_ID = re.compile(r"\b(?:com|org|net|io|app|dev|group|co|me)\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\b")
# Words that end in -ed but tell how someone feels or is ("I was stressed"): a state, not passive voice.
FEELINGS = {"stressed", "tired", "bored", "excited", "worried", "scared", "interested", "surprised", "pleased", "confused",
            "relaxed", "annoyed", "amazed", "disappointed", "embarrassed", "frustrated", "overwhelmed", "satisfied",
            "married", "ashamed", "exhausted", "thrilled", "delighted", "amused", "puzzled", "impressed", "relieved", "convinced"}
KNOWN = {"AI", "AIs", "OK", "PM", "AM", "USB", "PDF", "Mac", "TV", "ID", "PC", "PCs"}


def sentences(text):
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", text) if s.strip()]


def check(text, kind="description"):
    limit = 20 if kind == "steps" else 25
    flags, seen = [], set()
    ss = sentences(text)
    for s in ss:
        words = re.findall(r"[A-Za-z0-9'%]+", s)
        if len(words) > limit: flags.append("long sentence (%d words): %s" % (len(words), s[:60]))
        if any(m.group(2).lower() not in FEELINGS for m in PASSIVE.finditer(s)): flags.append("passive voice: %s" % s[:60])
        if len(re.findall(r"\b(and|but|so|which|while|because)\b", s, re.I)) >= 3: flags.append("more than one idea: %s" % s[:60])
        for w, plain in LONG_WORDS.items():
            if re.search(r"\b" + w + r"\b", s, re.I): flags.append('say "%s", not "%s"' % (plain, w))
        for t in TERM.findall(s):
            if t in KNOWN or t in seen: continue
            seen.add(t)
            if not DEFINED.search(s): flags.append('define "%s" the first time' % t)
    raw = RAW_ID.findall(text)
    for r in raw: flags.append('raw app ID "%s": say what it is in plain words' % r)
    if kind == "steps":
        nums = [int(m) for m in re.findall(r"(?m)^\s*(\d+)[.)]", text)]
        if nums and nums != list(range(1, len(nums) + 1)): flags.append("steps are not in order")
    score = 1 - min(1, len(flags) / max(1, len(ss)))
    return {"ok": score >= 0.8 and not raw, "score": round(score, 2), "sentences": len(ss), "flags": flags}


def _texts(root):
    for base in ("needs", "chats"):
        b = os.path.join(root, base)
        if not os.path.isdir(b): continue
        for dp, _, fs in os.walk(b):
            for f in fs:
                p = os.path.join(dp, f)
                try: raw = open(p, encoding="utf-8", errors="ignore").read()
                except OSError: continue
                try: d = json.loads(raw)
                except ValueError: continue
                stack = [d]
                while stack:
                    x = stack.pop()
                    if isinstance(x, dict):
                        for k, v in x.items():
                            if k in ("text", "title", "line", "say", "body", "answer", "reply", "response") and isinstance(v, str) and v.strip():
                                yield p, v
                            else: stack.append(v)
                    elif isinstance(x, list): stack.extend(x)


class ErgonomicsAgent:
    name = "ergonomics"
    metadata = {"name": "ergonomics",
                "description": "Checks that a line people read is plain: short sentences, active voice, one idea each, simple words, "
                               "terms defined on first use, steps in order. check takes text; scan reads the cards and chats.",
                "parameters": {"type": "object", "properties": {
                    "action": {"type": "string", "enum": ["rules", "check", "scan"]},
                    "text": {"type": "string"}, "kind": {"type": "string", "enum": ["description", "steps"]}}, "required": []}}

    def perform(self, action="rules", text="", kind="description", home="", **kw):
        if action == "rules":
            return {"ok": True, "rules": open(os.path.join(HERE, "ERGONOMICS.md"), encoding="utf-8").read()}
        if action == "check":
            return check(text or "", kind)
        if action == "scan":
            root = os.path.expanduser(home or "~/.openrappter")
            rows = [(p, t, check(t)) for p, t in _texts(root)]
            bad = [{"file": p, "text": t[:140], "flags": c["flags"][:3]} for p, t, c in rows if not c["ok"]]
            n = len(rows)
            return {"ok": not bad, "checked": n, "passed": n - len(bad), "worst": bad[:15],
                    "summary": "%d of %d things people read meet the plain-writing standard." % (n - len(bad), n)}
        return {"ok": False, "why": "action is rules, check or scan"}
