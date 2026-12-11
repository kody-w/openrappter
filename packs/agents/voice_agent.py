"""voice_agent.py: drafts replies in your voice from your own notes, and flags what your notes do not say.

action=learn reads your writing (.md/.txt/.json: notes, past messages) into <home>/memory/voice.json: how you
greet, how you sign off, how long your sentences are, and the facts you wrote down. action=draft answers each
question in a message only from those facts; a question it cannot answer is never guessed, it is listed under
"ask you". Standard library only.
"""
import collections
import glob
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
    "name": "@openrappter/voice_agent",
    "version": "1.0.0",
    "display_name": "Voice",
    "description": "Learns how you write from your notes, drafts replies in your voice, and asks you only what your notes don't say.",
    "author": "OpenRappter",
    "category": "writing",
    "tags": ["writing", "voice", "notes"],
    "requires_env": [],
    "example_call": "Draft a reply to this email the way I'd write it.",
}

STOP = set("a an the and or but if of to in on at for with from by is are was were be been it its this that these "
           "those i you we they he she my your our their me us do does did not no so as what when where who how why "
           "can could should would will just about into than then there here have has had any also which hi hey "
           "hello thanks please".split())
GREET = re.compile(r"^(hi|hey|hello|dear|morning|good morning|yo)\b[^\n]{0,30}$", re.I)
SIGN = re.compile(r"^(thanks|thank you|cheers|best|regards|talk soon|later|-\s*\w+)[^\n]{0,30}$", re.I)
ANSWER_AT = 0.5


def words(text):
    return {w for w in re.findall(r"[a-z0-9][a-z0-9'_-]*", text.lower()) if w not in STOP}


def sentences(text):
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", " ".join(text.split())) if s.strip()]


def read_texts(path):
    path = os.path.expanduser(path)
    files = [path] if os.path.isfile(path) else sorted(
        f for ext in ("md", "txt", "json") for f in glob.glob(os.path.join(path, "**", "*." + ext), recursive=True))
    for f in files:
        with open(f, encoding="utf-8", errors="replace") as fh:
            raw = fh.read()
        if f.endswith(".json"):
            try:
                data = json.loads(raw)
            except ValueError:
                continue
            items = data if isinstance(data, list) else [data]
            raw = "\n\n".join(i if isinstance(i, str) else str(i.get("text") or i.get("body") or "") for i in items)
        yield os.path.basename(f), raw


def learn(home, path):
    greets, signs, facts, lengths = collections.Counter(), collections.Counter(), [], []
    for name, text in read_texts(path):
        for block in re.split(r"\n\s*\n", text):
            lines = [l.strip() for l in block.splitlines() if l.strip() and not l.strip().startswith("#")]
            for l in lines:
                if GREET.match(l):
                    greets[l.rstrip(",")] += 1
                elif SIGN.match(l):
                    signs[l.rstrip(",")] += 1
                else:
                    for s in sentences(l.lstrip("-* ")):
                        lengths.append(len(s.split()))
                        if not s.endswith("?") and len(words(s)) >= 2:
                            facts.append({"text": s, "source": name})
    profile = {"greeting": greets.most_common(1)[0][0] if greets else "Hi,",
               "signoff": signs.most_common(1)[0][0] if signs else "Thanks",
               "avg_sentence_words": round(sum(lengths) / len(lengths), 1) if lengths else 12,
               "facts": facts}
    p = os.path.join(home or os.getcwd(), "memory", "voice.json")
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(profile, f, indent=1, ensure_ascii=False)
    return {k: v for k, v in profile.items() if k != "facts"} | {"facts_learned": len(facts)}


def load(home):
    with open(os.path.join(home or os.getcwd(), "memory", "voice.json"), encoding="utf-8") as f:
        return json.load(f)


def questions(message):
    qs = [s for s in sentences(message) if s.endswith("?")]
    return qs or [s for s in sentences(message) if words(s)][:1]


def draft(home, message, to=""):
    prof = load(home)
    answered, unsure = [], []
    for q in questions(message):
        qw = words(q)
        best = max(prof["facts"], key=lambda f: len(qw & words(f["text"])), default=None)
        score = len(qw & words(best["text"])) / (len(qw) or 1) if best else 0
        if best and score >= ANSWER_AT:
            answered.append({"question": q, "answer": best["text"], "from": best["source"], "confidence": round(score, 2)})
        else:
            unsure.append(q)
    greet = prof["greeting"]
    if to and not re.search(re.escape(to), greet, re.I):
        greet = re.sub(r"^(\w+)\b.*$", r"\1 " + to + ",", greet)
    body = [a["answer"] for a in answered]
    if unsure:
        body.append("Let me get back to you on the rest.")
    text = "\n\n".join([greet, " ".join(body), prof["signoff"]])
    return {"draft": text, "answered": answered, "ask_you": unsure,
            "note": "Nothing in the draft was guessed; every sentence comes from your notes." if not unsure else
                    f"{len(unsure)} question(s) are not in your notes, so I left them for you."}


class VoiceAgent(BasicAgent):
    def __init__(self):
        self.name = "Voice"
        self.metadata = {
            "name": self.name,
            "description": ("action=learn reads your notes/past writing (path to .md/.txt/.json file or folder); "
                            "action=draft writes a reply to 'message' in your voice using only facts from your notes "
                            "and returns 'ask_you' for questions the notes don't answer. Never guess those."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["learn", "draft"]},
                "path": {"type": "string"}, "message": {"type": "string"}, "to": {"type": "string"}},
                "required": ["action"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="draft", path="", message="", to="", home=None, **kwargs):
        try:
            result = learn(home, path) if action == "learn" else draft(home, message, to)
        except FileNotFoundError:
            result = {"error": "I haven't read your notes yet: run action=learn with a path first."}
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
