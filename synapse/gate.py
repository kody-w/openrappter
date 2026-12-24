"""What may leave this computer. Every model call of a chat passes here first.

From the Privacy Router (organ/privacy_router.py: the patterns, the placeholders that come back restored), with three
rules of OpenRappter's own:
- The question decides where it is answered. A secret, an ID or card number, somebody's health, or words the person
  called private: answered by the AI on this computer, or not at all. It never falls through to an account outside.
- What was said before, and what is remembered, never decides. It only goes out without its private parts.
- A question that goes on from a private one is private too, however far on, and so are the answers to them.
- What the app itself adds to a question (how long to answer, what is remembered, a card's note) is not the person's
  words: it does not decide, and loses its private parts like anything else.
- Source code (grow.rs) is not somebody's talk: only real keys and secrets written into it are hidden, and put back.
- E-mail addresses, phone and account numbers go out as placeholders, and are put back in the answer and in what an
  agent is asked to do.
How strict: "normal"; "strict" (a contact detail alone also keeps the question here); "here" (nothing ever goes out).
"""
import json, re

STAYED = "[This part stayed on the person's computer.]"
NOTE = ("Privacy note: values such as [EMAIL_1] or [PHONE_2] stand for real ones that are put back on the person's computer after "
        "you answer. Use them exactly as written, also in what you ask a tool to do, and never ask for or guess the real value.")
SECRET = re.compile(r"(?i)\b(?:password|passcode|passphrase|pin(?: code| number)?|api[_ -]?key|secret(?: key)?|access token|token)\s*(?:is\s*[:=]?|=|:)\s*(\S+)")
# In the person's own words, whatever comes after "my password is" is the password, unless it only says something about it.
SPOKEN = re.compile(r"(?i)(?<!\ba )\b(?:password|passcode|passphrase|pin(?: code| number)?)\b(?:[ \t]+(?:for|to|of|on|at|in)\b[^.:=?!\n]{1,40}?)?[ \t]*(?:\bis\b[ \t]*[:=]?|\bwas\b|[:=])[ \t]*(?:now|still)?[ \t]*(\S+)")
ABOUT = set("""a about again also always an another any asked at bad being both broken by case changed correct different empty enough expired fine for
forgotten from gone good hard hidden how i if in incorrect invalid just kept long lost missing my needed never no none not null of ok okay old on only optional or our
out permanent please private really required reset right safe same saved secret secure sent set short so somewhere still stored strong stuck temporary that the their there this to
too unknown unsafe unset very weak what when where who why with working written wrong your""".split())
CODE = re.compile(r"""(?i)\b\w*(?:password|passwd|api[_-]?key|secret|token)\w*["']?\s*[:=]\s*["']([^"'\s]{8,})["']""")
MUST_STAY = [
    ("SSN", re.compile(r"\b\d{3}-\d{2}-\d{4}\b")),
    ("SSN", re.compile(r"(?i)(?<=\b)(?:ssn\b|social security(?: number)?\b|social(?: number)?(?= (?:is|was)\b|[:#]))[^0-9\n]{0,20}\d{3} ?\d{2} ?\d{4}\b")),
    ("KEY", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|\Z)")),
    ("KEY", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[abpr]-[\w-]{10,}|AIza[\w-]{30,})")),
]
CARD = re.compile(r"\b(?:\d[ -]?){12,18}\d\b")
MASK = [
    ("EMAIL", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")),
    ("PHONE", re.compile(r"(?<![\w.-])(?:\+\d{1,3}[ .-]?)?(?:\(\d{3}\) ?|\d{3}[ .-])\d{3}[ .-]\d{4}(?![\w-])|(?<![\w.])\+\d{9,14}(?!\w)")),
]
ACCOUNT = re.compile(r"(?i)\b(?:account|acct|iban|routing|passport|licen[cs]e)\s*(?:no\.?|number|#)?\s*(?:is|[:#])?\s*((?=[A-Z0-9-]*\d{4})[A-Z0-9-]{6,})")
WHO = r"(?:my|our|i|i'm|i’m|me|his|her|he|she|their|they|patient(?:'s|’s)?|mom(?:'s|’s)?|dad(?:'s|’s)?|wife(?:'s|’s)?|husband(?:'s|’s)?|son(?:'s|’s)?|daughter(?:'s|’s)?|partner(?:'s|’s)?|[A-Z][a-z]+(?:'s|’s))"
ILL = (r"(?:diagnos(?:is|ed)|surgery|chemo\w*|cancer|tumou?r|hiv|aids|pregnan\w+|miscarriage|abortion|transplant|dialysis|overdose|rehab|therapist|"
       r"psychiatr\w+|depress(?:ed|ion)|anxiety|bipolar|suicid\w+|diabet\w+|medications?|prescri(?:bed|ption)|biopsy|blood (?:test|pressure|sugar)|std|"
       r"disability|addict(?:ed|ion)|sober|symptoms?|seizures?|dementia|alzheimer\w*|medical (?:records?|history|condition))")
HEALTH = re.compile(r"\b(?i:" + WHO[3:-1].replace("|[A-Z][a-z]+(?:'s|’s)", "") + r")\b[^.?!\n]{0,60}\b(?i:" + ILL + r")\b|\b[A-Z][a-z]+(?:'s|’s)\b[^.?!\n]{0,40}\b(?i:" + ILL + r")\b")
SAID_SO = re.compile(r"(?i)^\s*private(?:ly)?\s*[:,.!-]|\bbetween (?:us|you and me)\b|\boff the record\b|\bthis is (?:private|confidential|a secret)\b|"
                     r"\bkeep (?:this|it|that) (?:private|secret|to yourself|here|on (?:this|my) (?:mac|computer|laptop|machine))\b|"
                     r"\b(?:don'?t|don’t|do not|never) (?:send|share|upload) (?:this|it|that)\b")
FOLLOWS = re.compile(r"(?i)\b(?:it|that|this|those|these|them|he|she|him|her|and|also|more|again|why|else)\b")
WEB = re.compile(r"(?i)news|web|search|rss|wiki|weather")


def _luhn(v):
    d = [int(c) for c in re.sub(r"\D", "", v)][::-1]
    return 13 <= len(d) <= 19 and sum(x if i % 2 == 0 else (x * 2 - 9 if x > 4 else x * 2) for i, x in enumerate(d)) % 10 == 0


def _secretish(v):
    v = v.strip(".,;:'\"()[]{}")
    return len(v) >= 4 and v.lower() not in ("none", "null", "unset", "empty", "required", "missing", "never", "always", "wrong", "incorrect") and (
        bool(re.search(r"\d", v)) or len(v) >= 12)


# What the app puts around a question (creature.rs, name.rs, factbook.rs, mind.rs).
BEFORE = re.compile(r"\A(?:\(Your owner named you [^\n]*\)\n)?(?:Things the person told you to remember\.[^\n]*\n(?:- [^\n]*\n)+\n)?")
AFTER = re.compile(r"\n\n(?:Answer in under 60 words|\(For this answer: |Below are the words in my front window)")


def parts(text):
    """(before, the person's own words, after): the window they ask about counts as theirs."""
    b = BEFORE.match(text).end()
    a = AFTER.search(text, b)
    if not a:
        return text[:b], text[b:], ""
    if text[a.start():].startswith("\n\nBelow are"):
        end = text.rfind("\n</window>")
        end = len(text) if end < 0 else end + 10
        return text[:b], text[b:end], text[end:]
    return text[:b], text[b:a.start()], text[a.start():]


def in_code(text):
    """Keys and secrets written into source code: (value, kind)."""
    out = [(m.group(0), "KEY") for k, rx in MUST_STAY if k == "KEY" for m in rx.finditer(text)]
    return out + [(m.group(1), "SECRET") for m in CODE.finditer(text) if re.search(r"\d", m.group(1)) and re.search(r"[A-Za-z]", m.group(1))]


def hidden(text):
    """Values that never leave, whoever wrote them: (value, kind)."""
    out = [(m.group(0), k) for k, rx in MUST_STAY for m in rx.finditer(text)]
    out += [(m.group(0), "CARD") for m in CARD.finditer(text) if _luhn(m.group(0))]
    out += [(m.group(1).rstrip(".,;:!?)\"'"), "SECRET") for m in SECRET.finditer(text) if _secretish(m.group(1))]
    return out


def contacts(text):
    out = [(m.group(0), k) for k, rx in MASK for m in rx.finditer(text)]
    return out + [(m.group(1).rstrip("-"), "ACCOUNT") for m in ACCOUNT.finditer(text)]


def private(text, strict=False):
    """Why this may only be answered here, or None."""
    if hidden(text) or any(m.group(1).strip(".,;:!?()[]{}'\"").lower() not in ABOUT | {""} for m in SPOKEN.finditer(text)):
        return "it holds a secret or an ID number"
    if HEALTH.search(text):
        return "it is about somebody's health"
    if SAID_SO.search(text):
        return "you said it is private"
    if strict and contacts(text):
        return "it holds somebody's contact details"
    return None


# What the person says while an answer is under way (worker.py puts it in so). It belongs to the question before it.
CUT_IN = ("(I say this while you are working on it. It belongs to what I asked, and where the two differ, this counts:)\n\n",
          "(I said this while you were writing, and I have not seen your answer above. Give me one answer to all of it:)\n\n")


class Gate:
    def __init__(self, how="normal", code=None):
        """`code`: "files" (what was said before is source code), "all" (the question too), or None."""
        self.how, self.code, self.out, self.back, self.n = how, code, {}, {}, {}

    def turns(self, messages):
        """Which of the person's turns are private, by their place: a turn that goes on from a private one is too."""
        out, before = {}, None
        for i, m in enumerate(messages):
            if m.get("role") != "user":
                continue
            whole = m.get("content") or ""
            cut = next((c for c in CUT_IN if whole.startswith(c)), "")
            _, own, _ = parts(whole[len(cut):])
            why = private(own, self.how == "strict")
            if cut and not why:
                why = before
            # "And what should I ask the doctor about it?" goes on with a private question.
            if not why and before and len(own.split()) <= 14 and FOLLOWS.search(own):
                why = "it goes on from something private"
            out[i] = before = why
        return out

    def stays(self, messages):
        """Why this call must be answered on this computer, or None."""
        if self.how == "here":
            return "everything stays here"
        if self.code == "all":
            return None
        if self.code == "files":
            messages = messages[max([i for i, m in enumerate(messages) if m.get("role") == "user"], default=0):]
        turns = self.turns(messages)
        if not turns:
            return None
        last = max(turns)
        if turns[last]:
            return turns[last]
        names = {c.get("id"): (c.get("function") or {}).get("name", "") for m in messages for c in m.get("tool_calls") or []}
        for m in messages[last:]:   # what an agent just read to answer this one
            if m.get("role") == "tool" and not WEB.search(names.get(m.get("tool_call_id"), "")) and HEALTH.search(m.get("content") or ""):
                return "it is about somebody's health"
        return None

    def _mask(self, text, code=False):
        for v, kind in sorted(set(in_code(text) if code else hidden(text) + contacts(text)), key=lambda x: -len(x[0])):
            if v not in self.out:
                self.n[kind] = self.n.get(kind, 0) + 1
                self.out[v] = "[%s_%d]" % (kind, self.n[kind])
                self.back[self.out[v]] = v
        for v in sorted(self.out, key=len, reverse=True):
            text = text.replace(v, self.out[v])
        return text

    def _lines(self, text):
        return "\n".join(STAYED if (HEALTH.search(l) or SAID_SO.search(l)) else l for l in text.split("\n"))

    def outside(self, messages):
        """The same messages without what may not leave."""
        copy = json.loads(json.dumps(messages))
        last = max([i for i, m in enumerate(copy) if m.get("role") == "user"], default=-1)
        turns = {} if self.code else self.turns(copy)
        hide = False
        for i, m in enumerate(copy):
            role, text = m.get("role"), m.get("content")
            if role == "user" and i < last:
                hide = bool(turns.get(i))   # and so is the answer to it
            elif i >= last:
                hide = False
            if isinstance(text, str):
                if self.code and role != "system" and (i < last or self.code == "all"):
                    m["content"] = self._mask(text, code=True)
                elif hide and role != "system":
                    m["content"] = STAYED
                elif i < last:
                    m["content"] = self._mask(self._lines(text))
                elif i == last:
                    b, own, a = parts(text)
                    m["content"] = self._mask((self._lines(b) if b else "") + own + (self._lines(a) if a else ""))
                else:
                    m["content"] = self._mask(text)
            for c in m.get("tool_calls") or []:
                f = c.get("function") or {}
                if isinstance(f.get("arguments"), str):
                    f["arguments"] = "{}" if hide else self._mask(f["arguments"])
        if self.out:
            at = next((i + 1 for i, m in enumerate(copy) if m.get("role") == "system"), 0)
            copy.insert(at, {"role": "system", "content": NOTE})
        return copy

    def restore(self, text, inside_json=False):
        if not isinstance(text, str) or not self.back:
            return text
        def put(m):
            v = self.back.get("[%s_%s]" % (m.group(1).upper(), m.group(2)))
            return m.group(0) if v is None else (json.dumps(v)[1:-1] if inside_json else v)
        return re.sub(r"(?i)\[?\b(EMAIL|PHONE|ACCOUNT|CARD|SSN|KEY|SECRET)[ _-](\d+)\b\]?", put, text)

    def put_back(self, reply):
        for ch in reply.get("choices") or []:
            m = ch.get("message") or {}
            if m.get("content"):
                m["content"] = self.restore(m["content"])
            for c in m.get("tool_calls") or []:
                f = c.get("function") or {}
                f["arguments"] = self.restore(f.get("arguments"), inside_json=True)
        return reply


REMEMBER = re.compile(r"(?i)\b(?:remember|save|don'?t forget|do not forget|keep in mind|note (?:that|down)|make a note|memori[sz]e|store)\b")


def tools_here(tools, asked):
    """A private question is given no agent that could carry it out: only the memory, and only when asked to remember."""
    names = {"ManageMemory"} if REMEMBER.search(asked) else set()
    return [t for t in tools or [] if (t.get("function") or t).get("name") in names]


if __name__ == "__main__":   # words on the input: may they be handed to something other than /chat?
    import sys
    print(private(sys.stdin.buffer.read().decode("utf-8", "replace")) or "may go")
