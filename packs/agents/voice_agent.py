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
GREET = re.compile(r"^(hi|hey|hello|dear|dearest|my dear|my dearest|morning|good morning|yo|howdy)\b[^\n]{0,30}$", re.I)
SIGN = re.compile(r"^(?:(?:(?:warm|warmest|kind|kindest|best|many|with|with all my|all my|lots of|much)\s+)?(?:thanks|thank you|cheers|best|regards|wishes|talk soon|later|love|yours|hugs|take care|xx+)\b[^\n]{0,30}|[-–—]\s*[A-Z][\w.'-]*(?: [A-Z][\w.'-]*)?)$", re.I)
ANSWER_AT = 0.5


# Mail you exported: quoted replies, "On Mon, Sam wrote:" and header lines are someone else's words, not yours.
QUOTED = re.compile(r"^(?:>|(?:from|to|cc|bcc|subject|date|sent|reply-to):\s|on .{3,80}\bwrote:?$|-{2,}\s*original message)", re.I)


def stem(w):
    """shipped/ships/shipping -> ship: enough for a question's words to meet the note's."""
    for suf in ("ing", "ed", "es", "s"):
        if len(w) > len(suf) + 2 and w.endswith(suf):
            w = w[:-len(suf)]
            return w[:-1] if len(w) > 3 and w[-1] == w[-2] else w
    return w


def words(text):
    # ERR_GYRO_DRIFT is the words err, gyro, drift
    return {stem(w) for w in re.findall(r"[a-z0-9][a-z0-9'-]*", text.lower().replace("_", " ")) if w not in STOP}


def sentences(text):
    # '£45,000' and '0.42' stay whole: a sentence ends at . ! ? followed by a space, or after 。！？
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|(?<=[。！？])", " ".join(text.split())) if s.strip()]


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
        yield os.path.relpath(f, path) if os.path.isdir(path) else os.path.basename(f), raw


_INLINE_GREET = re.compile(r"^((?:hi|hey|hello|dear|good morning|morning)\b[^,.!?\n]{0,30})([,!])\s+(\S.*)$", re.I)
# '... Talk soon - M' / '... Cheers - Sam' at the end of a one-line email
_INLINE_DASH_SIGN = re.compile(r"^(.*?[.!?])\s+((?:talk soon|cheers|thanks|thank you|best|later|love|take care|regards)\b[^.!?\n]{0,10}?\s*[-–—]\s*[A-Z][\w.'-]*)\s*$", re.I)
_INLINE_SIGN = re.compile(r"^(.*?[.!?])\s+((?:(?:warm|warmest|kind|kindest|best|many|with)\s+)?(?:regards|thanks|thank you|cheers|wishes|best)[^,.\n]{0,15}),\s*"
                          r"([A-Z][\w.'-]*(?: [A-Z][\w.'-]*)?)\.?\s*$", re.I)


def unfold_one_liners(text):
    """A whole email on one line ('Dear families, ... Warm regards, Mr. T') is split into greeting, body and sign-off
    lines, so the voice is learned the same way as from a normal multi-line email."""
    out = []
    for line in text.splitlines():
        s = line.strip()
        g = _INLINE_GREET.match(s)
        if g:
            out += [g.group(1) + g.group(2), ""]
            s = g.group(3)
        m = _INLINE_SIGN.match(s)
        d = None if m else _INLINE_DASH_SIGN.match(s)
        if m:
            out += [m.group(1), "", m.group(2) + ",", m.group(3)]
        elif d:
            out += [d.group(1), "", d.group(2)]
        else:
            out.append(s if g else line)
    return "\n".join(out)


# A voice guide says how to sign: "Always close with 'Warm regards, Amara'", "Always sign '— Kenji'",
# "Sign off with Warm regards, Amara". That beats whatever the samples happen to end with.
SIGN_RULE = re.compile(r"\b(?:always\s+)?(?:sign(?:\s+off)?|close|end)(?:\s+(?:with|using|as))?\s*:?\s*['\"‘“]?(.+?)['\"’”]?\s*\.?$", re.I)
# Guide lines are instructions about writing, not facts to put in a letter.
RULE_LINE = re.compile(r"^(?:style rules?:?|use\b|always\b|never\b|keep\b|zero\b|avoid\b|no\b|don'?t\b|bullet|sign\b|close\b|"
                       r"(?:warm|formal|concise|friendly|short)(?:,|\s+and)\b|sample\s*\d*:?$|subject:)", re.I)
CJK = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]")
TRAIL_DASH_NAME = re.compile(r"^(.*?)\s*[–—]\s*([A-Z][\w.'-]*(?: [A-Z][\w.'-]*)?)\s*$")


# "I always open with Hey <name>! and sign off with Talk soon - M": one line, both rules.
RULE_START = r"^(?:[-*]\s*)?(?:(?:i|we)\s+)?(?:always\s+|usually\s+)?"
GREET_RULE = re.compile(RULE_START + r"(?:open|start|begin|greet)s?(?:\s+(?:my\s+|each\s+|every\s+|all\s+)?(?:replies|reply|emails?|e-mails?|messages?|letters?|notes?|mails?|texts?))?(?:\s+(?:with|using|by saying))\s*:?\s*['\"‘“]?(.+?)['\"’”]?"
                        r"(?=\s+(?:and|then)\s+(?:i\s+)?(?:always\s+)?(?:sign|close|end)|\s*[.;]?\s*$)", re.I)
SIGN_IN_LINE = re.compile(r"\b(?:sign(?:s|ed)?(?:\s+off)?|close|end)s?(?:\s+(?:with|using|as)|(?<=off))\s*:?\s*['\"‘“]?(.+?)['\"’”]?\s*\.?$", re.I)


def greet_rule(line):
    m = GREET_RULE.match(line.strip())
    if not m:
        return None
    v = m.group(1).strip().strip("'\"‘’“”").strip()
    return v if 0 < len(v) <= 40 else None


def sign_rule(line):
    # 'Close: at noon' / 'End: 5pm' are schedules; close/end only count as 'close with ...'
    if re.match(RULE_START + r"(?:close|end)s?\b(?!\s+(?:with|using|as)\b)", line.strip(), re.I):
        return None
    m = SIGN_RULE.search(line)
    if GREET_RULE.match(line.strip()):
        m = SIGN_IN_LINE.search(line)
    elif not m or not re.match(RULE_START + r"(?:sign|close|end)\b", line.strip(), re.I):
        return None
    if not m:
        return None
    v = m.group(1).strip().strip("'\"‘’“”").strip()
    if not v or len(v) > 40:
        return None
    # "Warm regards, Amara" is written on two lines in a letter
    two = re.match(r"^(.*?[a-z]),\s*([A-Z][\w.'-]*(?: [A-Z][\w.'-]*)?)$", v)
    return f"{two.group(1)},\n{two.group(2)}" if two else v


# only explicit labels: 'Opening: 9am Mon' or 'Closing: Friday 5pm' are schedules, not a greeting or sign-off
LABELED = re.compile(r"^(greeting|sign[\s-]?off)\s*:\s*(\S.*)$", re.I)
RECEIVED = re.compile(r"(^|/)(inbox|received|incoming|from-others|replies)(/|$)", re.I)


def learn(home, path):
    greets, signs, facts, lengths = collections.Counter(), collections.Counter(), [], []
    rule_sign, rule_greet, closing = None, None, None
    name_forms = collections.defaultdict(set)
    for name, text in read_texts(path):
        if RECEIVED.search(name):
            continue  # mail others sent you: their greeting, sign-off and claims are not yours
        text = unfold_one_liners(text)
        for block in re.split(r"\n\s*\n", text):
            lines = [l.strip() for l in block.splitlines() if l.strip() and not l.strip().startswith("#")
                     and not QUOTED.match(l.strip())]
            for k, l in enumerate(lines):
                prev = lines[k - 1] if k else ""
                lab = LABELED.match(l.lstrip("-* "))
                if lab:  # 'Greeting: My dearest Lily,' / 'Sign-off: With all my love, Grandpa G' set them verbatim
                    v = lab.group(2).strip().strip("'\"‘’“”").strip()
                    if lab.group(1).lower().startswith("greet"):
                        rule_greet = v
                    else:
                        two = re.match(r"^(.*?[a-z]),\s*([A-Z][\w.'-]*(?: [A-Z][\w.'-]*)?)$", v)
                        rule_sign = f"{two.group(1)},\n{two.group(2)}" if two else v
                    continue
                if os.path.basename(name).startswith("remembered") and SIGN.match(l):
                    two = re.match(r"^(.*?[a-z]),\s*([A-Z][\w.'-]*(?: [A-Z][\w.'-]*)?)$", l)
                    rule_sign = f"{two.group(1)},\n{two.group(2)}" if two else l  # a bare closing you told me once
                    continue
                g, r = greet_rule(l.lstrip("-* ")), sign_rule(l.lstrip("-* "))
                if g:
                    rule_greet = g
                if r:
                    rule_sign = r
                if g or r:
                    continue
                if RULE_LINE.match(l.lstrip("-* ")):
                    continue
                if CJK.search(l) and not words(l) and k + 1 < len(lines) and SIGN.match(lines[k + 1]):
                    closing = l  # '確認お願いします。' right above '— Kenji' closes every letter
                    continue
                tail = TRAIL_DASH_NAME.match(l)
                if tail and not SIGN.match(l):
                    signs["— " + tail.group(2)] += 1
                    l = tail.group(1).rstrip(" :")
                    if not l:
                        continue
                if GREET.match(l):
                    greets[l.rstrip(",")] += 1
                    t = re.match(r"^(\w+(?:\s+\w+)?)\s+([A-Z][\w'-]*)\s*([,!]?)$", l)
                    if t and t.group(1).lower() not in ("good", "my"):
                        name_forms[(t.group(1), t.group(3))].add(t.group(2))
                elif SIGN.match(l):
                    nxt = lines[k + 1] if k + 1 < len(lines) else ""
                    # "Cheers," then "Priya" on the next line: the name is part of the sign-off.
                    named = re.fullmatch(r"[A-Z][\w.'-]*(?: [A-Z][\w.'-]*)?", nxt) is not None
                    signs[l.rstrip(",") + (",\n" + nxt if named else "")] += 1
                elif prev and SIGN.match(prev) and re.fullmatch(r"[A-Z][\w.'-]*(?: [A-Z][\w.'-]*)?", l):
                    continue
                else:
                    for s in sentences(l.lstrip("-* ")):
                        lengths.append(len(s.split()))
                        if not s.endswith("?") and (len(words(s)) >= 2 or CJK.search(s)):
                            facts.append({"text": s, "source": os.path.basename(name)})
    learned = greets.most_common(1)[0][0] if greets else None
    # the same opening to different people is a pattern with a name in it
    pattern = max(((k, v) for k, v in name_forms.items() if len(v) >= 2), key=lambda kv: len(kv[1]), default=None)
    if pattern and (not learned or sum(greets[f"{pattern[0][0]} {n}{pattern[0][1]}".rstrip(",")] for n in pattern[1]) >= greets[learned]):
        learned = f"{pattern[0][0]} <name>{pattern[0][1]}"
    if rule_greet and learned and " " not in rule_greet.strip(" ,!") and learned.lower().startswith(rule_greet.strip(" ,!").lower()):
        rule_greet = learned  # 'Start with Hey' + samples 'Hey Dana!' -> 'Hey <name>!'
    elif rule_greet and " " not in rule_greet.strip(" ,!"):
        rule_greet = rule_greet.strip(" ,!") + " <name>,"
    profile = {"greeting": rule_greet or learned or "Hi,",
               "signoff": rule_sign or (signs.most_common(1)[0][0] if signs else "Thanks"),
               "closing": closing,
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
    """Each thing asked: 'Hi Felix, can you confirm the delivery date and your rate for the icons?' is two
    questions (the date, the rate); the greeting is not one."""
    qs = [s for s in sentences(message) if s.endswith("?")] or [s for s in sentences(message) if words(s)][:1]
    out = []
    for q in qs:
        q = re.sub(r"^(?:hi|hey|hello|dear)\b[^,]{0,30},\s*", "", q, flags=re.I)
        parts = [p.strip(" ?") for p in re.split(r",\s+|\s+\band\b\s+|\s+\balso\b\s+", q) if len(words(p)) >= 2]
        out += [p + "?" for p in parts] if len(parts) > 1 else [q]
    return out


THANKS_ASK = re.compile(r"^(?:please\s+|can you\s+|could you\s+)?(?:draft|write|send)\s+(?:me\s+)?(?:a|an)?\s*(?:formal\s+|short\s+|warm\s+)*"
                        r"thank[- ]you\s+(?:letter|note|email|message)(?:\s+to\s+[\w .'-]+?)?\s+for\s+(?:her|his|their|your|the)\s+(.+?)\.?$", re.I)
WANTS_JA = re.compile(r"japanese|\bjp\b|日本語|\ben\s*\+\s*jp\b", re.I)
LABEL = re.compile(r"^[A-Z][\w .'-]{0,40}\([^)]{1,30}\):\s*")


def _nums(t):
    return set(re.findall(r"\d[\d,.]*\d|\d", t))


def draft(home, message, to=""):
    prof = load(home)
    answered, unsure = [], []
    asked = [x for x in sentences(message) if x.endswith("?")]
    facts = [f for f in prof["facts"] if not CJK.search(f["text"])]
    for q in questions(message):
        qw = words(q)
        ranked = sorted(facts, key=lambda f: -len(qw & words(f["text"])))
        best = ranked[0] if ranked else None
        hit = len(qw & words(best["text"])) if best else 0
        score = hit / (len(qw) or 1)
        if best and score >= ANSWER_AT and hit >= min(2, len(qw)):  # one shared word ('Acme') is not an answer
            answered.append({"question": q, "answer": best["text"], "from": best["source"], "confidence": round(score, 2)})
            continue
        # two notes that together answer it ('ERR_GYRO_DRIFT=0.42' + 'Hold entire #K-209 lot'), each sharing 2 words
        second = max(ranked[1:], key=lambda f: len((qw & words(f["text"])) - words(best["text"])), default=None) if best else None
        pair = [f for f in (best, second) if f and len(qw & words(f["text"])) >= 2]
        both = qw & set().union(*(words(f["text"]) for f in pair)) if len(pair) == 2 else set()
        if len(both) / (len(qw) or 1) >= ANSWER_AT:
            for f in pair:
                answered.append({"question": q, "answer": f["text"], "from": f["source"], "confidence": round(len(both) / len(qw), 2)})
        elif not asked and best and hit >= 3:
            # what you want said is backed by a note sharing three of its words
            answered.append({"question": q, "answer": best["text"], "from": best["source"], "confidence": round(score, 2)})
        elif asked:
            unsure.append(q)
    greet = prof["greeting"]
    if re.search(r"<\s*name\s*>|\[\s*name\s*\]|\{\s*name\s*\}", greet, re.I):
        greet = re.sub(r"\s*(?:<\s*name\s*>|\[\s*name\s*\]|\{\s*name\s*\})", f" {to}" if to else "", greet, flags=re.I).strip()
    elif to and not re.search(re.escape(to), greet, re.I):
        # keep your own greeting ('My dearest', 'Hey') and swap only the name in it
        m = re.match(r"^(.*?)(?:\s+[A-Z][\w.'-]*)?\s*([,!]?)$", greet.rstrip())
        greet = f"{m.group(1)} {to}{m.group(2) or ','}" if m else f"{greet} {to},"
    body = []
    if not asked:
        # Not a question but what you want said ('Thank you for your £45,000 commitment...', 'Please draft a
        # thank-you letter for her commitment to X'): your words lead the letter, your notes only back them up.
        for x in sentences(message):
            t = THANKS_ASK.match(x)
            if t:
                x = f"Thank you for your {t.group(1)}."
            # 'your commitment' + a note saying 'Committed £45,000 for ...' -> 'your £45,000 commitment'
            if re.match(r"^thank you for (?:your|the)\b", x, re.I) and not re.search(r"[£$€]\s?\d", x):
                for a in answered:
                    money = re.search(r"[£$€]\s?\d[\d,.]*\s?(?:[kKmMbB]n?\b)?", a["answer"])
                    if money and len(words(a["answer"]) & words(x)) >= 2:
                        x = re.sub(r"^(thank you for (?:your|the))\s+", lambda m: f"{m.group(1)} {money.group(0).strip()} ", x, count=1, flags=re.I)
                        break
            elif re.match(r"^(?:please\s+)?(?:include|add|draft|write|send|reply|answer)\b", x, re.I):
                continue
            body.append(x)
    said = " ".join(body)
    for a in answered:
        text = LABEL.sub("", a["answer"])
        text = text[0].upper() + text[1:] if text else text
        # a note that only repeats what the letter already says (same numbers, same words) is proof, not text
        if text in body or (not asked and _nums(text) <= _nums(said) and len(words(text) - words(said)) <= 2):
            continue
        body.append(text)
    if unsure:
        body.append("Let me get back to you on the rest.")
    paragraph = " ".join(dict.fromkeys(body)).strip()
    if WANTS_JA.search(message) or CJK.search(message):
        # asked for Japanese (or written in it): your own Japanese lines about the same thing, as their own paragraph
        ja = [f["text"] for f in prof["facts"] if CJK.search(f["text"]) and words(f["text"])]
        mine = words(" ".join(body + [message]))
        ja = [t for t in ja if len(words(t) & mine) >= 2] or ja[-1:]
        if ja:
            paragraph = (paragraph + "\n\n" if paragraph else "") + " ".join(dict.fromkeys(ja))
    sign = prof["signoff"]
    if prof.get("closing") and prof["closing"] not in paragraph:
        sign = prof["closing"] + "\n" + sign
    text = "\n\n".join([greet, paragraph, sign])
    return {"draft": text, "answered": answered, "ask_you": unsure,
            "note": "Nothing in the draft was guessed; every sentence comes from your notes or your message." if not unsure else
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
