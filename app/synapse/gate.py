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
- A file made in private goes by no name out there: [FILE_1].pdf, put back like the rest.
- E-mail addresses, phone and account numbers go out as placeholders, and are put back in the answer and in what an
  agent is asked to do.
How strict: "normal"; "strict" (a contact detail alone also keeps the question here); "here" (nothing ever goes out).
"""
import hashlib, json, re

STAYED = "[This part stayed on the person's computer.]"
NOTE = ("Privacy note: values such as [EMAIL_1] or [PHONE_2] stand for real ones that are put back on the person's computer after "
        "you answer. Use them exactly as written, also in what you ask a tool to do, and never ask for or guess the real value.")
SECRET = re.compile(r"(?i)\b(?:password|passcode|passphrase|pin(?: code| number)?|api[_ -]?key|secret(?: key)?|access token|token)\s*(?:is\s*[:=]?|=|:)\s*(\S+)")
# The number that opens a door or a safe.
OPENS = re.compile(r"(?i)\b(?:alarm|door|gate|garage|entry|access|security|safe|vault|lock(?:er|box)?)\s+(?:code|combination)\b[^.?!\n0-9]{0,30}\b(\d[\d #*-]{2,}\d)")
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
    ("PHONE", re.compile(r"(?<![\w.-])(?:\+\d{1,3}[ .-]?)?(?:\(\d{3}\) ?|\d{3}[ .-])\d{3}[ .-]\d{4}(?![\w-])|(?<![\w.])\+\d{9,14}(?!\w)|(?<![\w.])(?=\+(?:[ .()-]*\d){8,15}(?!\d))(?!\+\d+\.\d+(?![ .()-]*\d))\+\d{1,3}(?:[ .-]?\(?\d{1,5}\)?){2,5}(?![\w-])")),
]
ACCOUNT = re.compile(r"(?i)\b(?:account|acct|iban|routing|passport|licen[cs]e)\s*(?:no\.?|number|#)?\s*(?:is|[:#])?\s*((?=[A-Z0-9-]*\d{4})[A-Z0-9-]{6,})")
# As it is written on paper, in groups of four. Its own check digits tell it from an order number.
IBAN = re.compile(r"(?i)\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b")
# {"password": "swordfish"}: what an ability is handed, and what it hands back.
IN_JSON = re.compile(r"""(?i)"[\w -]*(?:password|passwd|passcode|passphrase|pin|api[_ -]?key|secret|token)"\s*:\s*"((?:[^"\\]|\\.){4,})\"""")
WHO = r"(?:the person(?:'s|’s)?|my|our|i|i'm|i’m|me|his|her|he|she|their|they|patient(?:'s|’s)?|mom(?:'s|’s)?|dad(?:'s|’s)?|wife(?:'s|’s)?|husband(?:'s|’s)?|son(?:'s|’s)?|daughter(?:'s|’s)?|partner(?:'s|’s)?|[A-Z][a-z]+(?:'s|’s))"
ILL = (r"(?:diagnos(?:is|ed)|surgery|chemo\w*|cancer|tumou?r|hiv|aids|pregnan\w+|miscarriage|abortion|transplant|dialysis|overdose|rehab|therapist|"
       r"psychiatr\w+|depress(?:ed|ion)|anxiety|bipolar|suicid\w+|diabet\w+|medications?|prescri(?:bed|ption)|biopsy|blood (?:test|pressure|sugar)|std|"
       r"disability|addict(?:ed|ion)|sober|symptoms?|seizures?|dementia|alzheimer\w*|medical (?:records?|history|condition))")
HEALTH = re.compile(r"\b(?i:" + WHO[3:-1].replace("|[A-Z][a-z]+(?:'s|’s)", "") + r")\b[^.?!\n]{0,60}\b(?i:" + ILL + r")\b|\b[A-Z][a-z]+(?:'s|’s)\b[^.?!\n]{0,40}\b(?i:" + ILL + r")\b")
# In a letter it is "your": a doctor's, a laboratory's, a clinic's. Narrower, for contracts and offers speak of "your medical condition" too.
A_LETTER = re.compile(r"(?i)\byour\s+(?:[\w'’-]+\s+){0,3}?(?:diagnosis|surgery|chemo\w*|cancer|tumou?r|hiv|pregnancy|miscarriage|transplant|dialysis|rehab|depression|anxiety|diabetes|"
                      r"prescriptions?|biopsy|blood (?:tests?|pressure|sugar|results?)|(?:lab(?:oratory)?|x-?ray|mri|ct|pathology) (?:scan |test )?(?:results?|reports?)|(?:test|scan) (?:results?|reports?) from the (?:lab|clinic|doctor|hospital)|"
                      r"seizures?|dementia|mammogram|colonoscopy|ultrasound|cholesterol|medical records?)\b|^\s*patient(?:['’]s)?(?: name| id| no\.?| number)?\s*[:#]|\bdate of birth\b[^\n]{0,80}\bpatient\b", re.M)
SAID_SO = re.compile(r"(?i)^\s*private(?:ly)?\s*[:,.!-]|\bbetween (?:us|you and me)\b|\boff the record\b|\bthis is (?:private|confidential|a secret)\b|"
                     r"\bkeep (?:this|it|that) (?:private|secret|to yourself|here|on (?:this|my) (?:mac|computer|laptop|machine))\b|"
                     r"\b(?:don'?t|don’t|do not|never) (?:send|share|upload) (?:this|it|that)\b")
# "Draft a reply to Alex. Don't send it yet" is about a letter that is to be written, not a secret.
NOT_YET = re.compile(r"(?i)\b(?:don'?t|don’t|do not|never) send (?:this|it|that)\b(?P<then>[^.!?\n]{0,40})")
A_DRAFT = re.compile(r"(?i)\b(?:draft|repl(?:y|ies)|write|compose|prepare|answer)\b")
YET = re.compile(r"(?i)^\s*(?:off )?(?:yet|until|till|before|for now|now|without|myself|by yourself|yourself)\b")
AWAY = re.compile(r"(?i)^\s*(?:to (?:any|the cloud|the internet|an? |copilot|claude|openai|google|microsoft)|any|out\b|off (?:my|this|the)|outside|online|elsewhere|over)")
FOLLOWS = re.compile(r"(?i)\b(?:it|that|this|those|these|them|he|she|him|her|and|also|more|again|why|else)\b")
# "This week" points at a day, not at what was said.
A_TIME = re.compile(r"(?i)\b(?:this|these|that)\s+(?:past\s+|coming\s+)?(?:week|weekend|month|year|morning|afternoon|evening|night|spring|summer|autumn|fall|winter|christmas|season|days|(?:mon|tues|wednes|thurs|fri|satur|sun)day)s?\b")
# With a file handed over (given.rs), "this" is the file. "And this?" or "what does it say about her?" still goes on.
THE_FILE = re.compile(r"(?i)\b(?:it|that|this|those|these|them)\b")
HANDED = "the person handed you with this: "
# What the worker tells an AI that has the memory (worker.py, KEEP): not the small one, which would say it remembers and can't.
ONLY_ONCE = re.compile(r"\n*This person should have to tell you things only once\..*?a file or a mail\.", re.S)
WEB = re.compile(r"(?i)news|web|search|rss|wiki|weather")


def _luhn(v):
    d = [int(c) for c in re.sub(r"\D", "", v)][::-1]
    return 13 <= len(d) <= 19 and sum(x if i % 2 == 0 else (x * 2 - 9 if x > 4 else x * 2) for i, x in enumerate(d)) % 10 == 0


def _iban(v):
    v = v.replace(" ", "")
    return int("".join(str(int(c, 36)) for c in v[4:] + v[:4])) % 97 == 1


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
    # In what an ability hands back (JSON) the next line begins with a written-out \\n: that is not part of the password.
    said = [m.group(1) for m in SECRET.finditer(text)]
    if text.lstrip().startswith("{"):
        said = [re.split(r"""\\[nrt"]""", v)[0] for v in said]
        out += [(v, "SECRET") for v in IN_JSON.findall(text) if v.lower() not in ABOUT and " " not in v]
    out += [(v.rstrip(".,;:!?)]}\"'"), "SECRET") for v in said if _secretish(v)]
    return out


def contacts(text):
    out = [(m.group(0), k) for k, rx in MASK for m in rx.finditer(text)]
    out += [(m.group(1), "SECRET") for m in OPENS.finditer(text)]
    out += [(m.group(0), "ACCOUNT") for m in IBAN.finditer(text) if _iban(m.group(0))]
    return out + [(m.group(1).rstrip("-"), "ACCOUNT") for m in ACCOUNT.finditer(text)]


def said_so(text):
    """Whether the person says that this is private."""
    def of_a_letter(m):
        then = m.group("then")
        return m.group(0) if AWAY.search(then) or not (YET.search(then) or A_DRAFT.search(text)) else then
    return SAID_SO.search(NOT_YET.sub(of_a_letter, text))


def private(text, strict=False):
    """Why this may only be answered here, or None."""
    if hidden(text) or any(m.group(1).strip(".,;:!?()[]{}'\"").lower() not in ABOUT | {""} for m in SPOKEN.finditer(text)):
        return "it holds a secret or an ID number"
    if HEALTH.search(text):
        return "it is about somebody's health"
    if said_so(text):
        return "you said it is private"
    if strict and contacts(text):
        return "it holds somebody's contact details"
    return None


# What the person says while an answer is under way (worker.py puts it in so). It belongs to the question before it.
CUT_IN = ("(I say this while you are working on it. It belongs to what I asked, and where the two differ, this counts:)\n\n",
          "(I said this while you were writing, and I have not seen your answer above. Give me one answer to all of it:)\n\n")


def told_in(text):
    """What an ability brought is often JSON: its line ends are written out there."""
    return text.replace("\\n", "\n").replace('": "', '": \n')


def about_health(text):
    return bool(HEALTH.search(text) or A_LETTER.search(told_in(text)))


def some_apart(text):
    """Several files read at once, and a few of them about somebody's health: those stay here, and the question about all
    the others can still go out. When it is most of them, or one alone was read, the whole question stays (`stays`)."""
    if not about_health(text):
        return text
    try:
        d = json.loads(text)
    except ValueError:
        return text
    for k in ("files", "read") if isinstance(d, dict) else ():
        all_ = d.get(k)
        if isinstance(all_, list) and len(all_) > 3 and all(isinstance(x, dict) for x in all_):
            theirs = [about_health(json.dumps(x, ensure_ascii=False)) for x in all_]
            if sum(theirs) * 2 < len(all_):
                d[k] = [dict({f: x[f] for f in ("file", "in") if f in x}, text=ONE_STAYS) if no else x for x, no in zip(all_, theirs)]
                return json.dumps(d, ensure_ascii=False)
    return text


ONE_STAYS = "(Not read out: it is about somebody's health, so it stays on this computer. Say so when it matters. They can ask about it by its name alone; then the AI on this computer answers.)"


class Gate:
    def __init__(self, how="normal", code=None):
        """`code`: "files" (what was said before is source code), "all" (the question too), or None."""
        self.how, self.code, self.out, self.back, self.n, self.files = how, code, {}, {}, {}, {}

    def made_here(self, names):
        """The files that were made in private: outside they have a number and their kind, and no name."""
        for n in names:
            self.files.setdefault(n, "[FILE_%d]%s" % (len(self.files) + 1, re.search(r"(?:\.\w{1,5})?$", n).group()))

    def _unnamed(self, text, back=False):
        for n in sorted(self.files, key=len, reverse=True):
            if back:
                text = text.replace(self.files[n], n)
            else:
                text = text.replace(n, self.files[n]).replace(json.dumps(n)[1:-1], self.files[n]).replace(json.dumps(n, ensure_ascii=False)[1:-1], self.files[n])
        return text

    def tools(self, tools):
        """What the abilities say of themselves names the files the person has."""
        return json.loads(self._unnamed(json.dumps(tools, ensure_ascii=False))) if tools and self.files else tools

    def piece_by_piece(self, parts):
        """The names put back in an answer that comes a few letters at a time: "[FI" waits for the rest of it."""
        held = ""
        for kind, what in parts:
            if kind == "delta" and self.files:
                held += what
                at = held.rfind("[")
                cut = at if at >= 0 and len(held) - at < 20 and re.fullmatch(r"\[(?:F(?:I(?:L(?:E(?:_(?:\d+(?:\](?:\.\w{0,5})?)?)?)?)?)?)?)?", held[at:]) else len(held)
                what, held = self._unnamed(held[:cut], back=True), held[cut:]
                if what:
                    yield kind, what
                continue
            if held:
                yield "delta", self._unnamed(held, back=True)
                held = ""
            if kind == "done" and self.files:
                what = dict(what, message=self.put_back({"choices": [{"message": dict(what.get("message") or {})}]})["choices"][0]["message"])
            yield kind, what

    def turns(self, messages):
        """Which of the person's turns are private, by their place: a turn that goes on from a private one is too."""
        out, before = {}, None
        for i, m in enumerate(messages):
            if m.get("role") != "user":
                continue
            whole = m.get("content") or ""
            cut = next((c for c in CUT_IN if whole.startswith(c)), "")
            _, own, after = parts(whole[len(cut):])
            why = private(own, self.how == "strict")
            if cut and not why:
                why = before
            # "And what should I ask the doctor about it?" goes on with a private question.
            if not why and before and len(own.split()) <= 14 and FOLLOWS.search(A_TIME.sub("", THE_FILE.sub("", own) if HANDED in after else own)):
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
            if m.get("role") == "tool" and not WEB.search(names.get(m.get("tool_call_id"), "")) and about_health(some_apart(m.get("content") or "")):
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
        return "\n".join(STAYED if (about_health(l) or said_so(l)) else l for l in text.split("\n"))

    def outside(self, messages):
        """The same messages without what may not leave."""
        copy = json.loads(json.dumps(messages))
        last = max([i for i, m in enumerate(copy) if m.get("role") == "user"], default=-1)
        turns = {} if self.code else self.turns(copy)
        hide = False
        for i, m in enumerate(copy):
            role, text = m.get("role"), m.get("content")
            if role == "tool" and isinstance(text, str):
                text = m["content"] = some_apart(text)
            if role == "user" and i < last:
                hide = bool(turns.get(i))   # and so is the answer to it
            elif i >= last:
                hide = False
            if isinstance(text, str):
                if self.code and role != "system" and (i < last or self.code == "all"):
                    m["content"] = self._mask(text, code=True)
                elif hide and role != "system":
                    m["content"] = STAYED + (" It did not work." if role == "tool" and re.search(r'"status": ?"error"', text) else "")
                    there = [self.files[n] for n in self.files if n in text or json.dumps(n)[1:-1] in text]
                    if role == "tool" and there:
                        m["content"] += " A file was made there: %s." % ", ".join(there)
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
        if self.files:
            for m in copy:
                if isinstance(m.get("content"), str):
                    m["content"] = self._unnamed(m["content"])
                for c in m.get("tool_calls") or []:
                    f = c.get("function") or {}
                    if isinstance(f.get("arguments"), str):
                        f["arguments"] = self._unnamed(f["arguments"])
        if self.out:
            at = next((i + 1 for i, m in enumerate(copy) if m.get("role") == "system"), 0)
            copy.insert(at, {"role": "system", "content": NOTE})
        return copy

    def restore(self, text, inside_json=False):
        if not isinstance(text, str):
            return text
        for n, out in self.files.items():
            text = text.replace(out, json.dumps(n)[1:-1] if inside_json else n)
        if not self.back:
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


# Told to keep something, and not: "how do I store a password?", "do you remember what I said?"
REMEMBER = re.compile(r"""(?ix)(?:(?:^|[.!?,;:\n]\s*|\band\s+|\bso\s+|\bplease\s+|\b(?:can|could|would|will)\s+you\s+(?:please\s+)?)
    (?:remember|save|store|don'?t\s+forget|do\s+not\s+forget|keep\s+in\s+mind|note\s+(?:that|down)|make\s+a\s+note|write\s+down|memori[sz]e)\b
    (?!\s+(?:what|when|who|where|how|why|if|whether|anything|me)\b[^:]*\?)
    |\b(?:remember|save|store|note|memori[sz]e)\s+(?:it|that|this)\b(?![^.!]*\?)|\bremember[.!]?\s*$)""")
JOBS = re.compile(r"(?i)^(?:so |and |ok(?:ay)?,? )?(?:how|what|which|where|are|is|list|show|did)\b.{0,40}\b(?:my|the|your|long) jobs?\b.{0,30}$")


def tools_here(tools, asked):
    """A private question is given no agent that could carry it out: only the memory, and only when asked to remember."""
    names = {"ManageMemory"} if REMEMBER.search(asked) else set()
    return [t for t in tools or [] if (t.get("function") or t).get("name") in names]


# In a Brainstem's own soul these are for a big model: how to install more of it, and its next tiers.
FOR_BIG_ONES = ("Identity", "What You Know", "Tier 2", "How to Help")


_DAY = r"(?:day|night|morning|evening|afternoon|noon|week|weekday|month|hour|(?:mon|tues|wednes|thurs|fri|satur|sun)day)s?"
LATER = re.compile(r"""(?ix)\bin\s+the\s+background\b
    |\b(?:every|each)\s+(?:\w+\s+)?%s\b.*\bat\s+(?:\d|noon|midnight) | \bat\s+\d[\d:.]*\s*(?:am|pm|o'?clock)?\s*(?:on\s+)?(?:every|each)\s+%s\b
    |^(?:please\s+)?(?:every|each)\s+(?:\w+\s+)?%s\b""" % (_DAY, _DAY, _DAY))
ASKS = re.compile(r"(?i)^(?:what|when|who|where|how|why|is|are|do|does|did|was|were|which)\b|\?\s*$")


# Something about themselves that stays so, and nothing asked: that is to be remembered.
TELLS = re.compile(r"(?i)^\W*(?:(?:hi|hey|hello)\W+)?(?:my (?:\w+ )?(?:name|birthday|address|\w+'s (?:name|birthday)) is|my (?:wife|husband|partner|son|daughter|mother|father|mom|dad|sister|brother|dog|cat|boss|doctor)s? (?:is|are) (?:called|named)|i(?:'m| am) called|call me|i live in|i was born)\s+(?!not\b)\w")
# What the window says beside the words when a file came with them (src/given.rs, `note`).
WITH_FILE = re.compile(r"the person handed you with this: (.+?)\. Read it with ReadFile")
A_FILE = re.compile(r"(?i)\b(?:write|make|create|draft|turn|put|give|save)\b.{0,300}\b(?:as|in|into)\s+(?:a|an)?\s*(?:word|excel|powerpoint|pdf|text)\b|\b(?:write|make|create)\b.{0,40}\b(?:word|excel|powerpoint|pdf)\s+(?:file|document|table|sheet|slides?|presentation)\b")


WIFI = re.compile(r"(?i)\b(?:wi-?\s?fi|wlan)\b")
ON_PAPER = re.compile(r"(?i)\b(?:signs?|posters?|cards?|labels?|sheets?|notes?|qr|to scan)\b")
WIFI_NAME = re.compile(r"""(?i)\b(?:called|named|ssid(?:\s+is)?|name(?:\s+is)?|network(?:\s+is)?)\b[\s:]*["\u201c]?([^"\u201d\n]+?)["\u201d]?\s*(?=[,.;\n]|\b(?:and|with)\b|\b(?:the |its )?password\b|$)""")
WIFI_WORD = re.compile(r"""(?i)\bpass(?:word|code|phrase)\b\s*(?:is\b|=|:)?\s*:?\s*(?:["\u201c]([^"\u201d\n]+)["\u201d]|(\S+))""")


def wifi_sign(asked, before=""):
    """A sign that brings guests into the Wi-Fi: what MakeFile needs for it, or the words that ask for what is missing, or
    None. The password makes the question private, and for this one no AI is needed at all."""
    if not (WIFI.search(before + " " + asked) and ON_PAPER.search(before + " " + asked)) or ASKS.search(asked.strip()) and not re.match(r"(?i)\s*(?:can|could|would|will|please)\b", asked):
        return None
    word = WIFI_WORD.search(asked)
    word = word and (word.group(1) or word.group(2).rstrip(".,;)"))
    if not word or word.lower() in ABOUT:
        return None
    names = [m.group(1).strip() for m in WIFI_NAME.finditer(before + "\n" + asked) if m.group(1).strip().lower() not in ABOUT | {"is"}]
    if not names:
        return "What is your Wi-Fi called? Tell me its name and the password in one message, and I make the sign. Both stay on this computer."
    safe = lambda t: re.sub(r'([\\;,:"])', r"\\\1", t)
    return {"kind": "pdf", "name": "Wi-Fi sign", "sign": True, "text": "# Wi-Fi\n%s\nPassword: %s" % (names[-1], word), "scan": "WIFI:T:WPA;S:%s;P:%s;;" % (safe(names[-1]), safe(word))}


def few_fields(only, asked):
    """MakeFile for the small AI: only what this file needs. With every field before it, it fills in the odd ones and forgets the words."""
    out = []
    for t in only:
        f = t.get("function") or t
        p = f.get("parameters") or {}
        if f.get("name") == "MakeFile" and "text" in (p.get("properties") or {}):
            table = re.search(r"(?i)\bexcel\b|\bspread ?sheet\b", asked)
            keep = ["kind", "name", "rows"] if table else ["kind", "name", "text"]
            t = {"type": "function", "function": {**f, "parameters": {**p, "properties": {k: v for k, v in p["properties"].items() if k in keep}, "required": [k for k in keep if k in p["properties"]]}}}
        out.append(t)
    return out


def makes_here(tools, asked):
    """A file may be made of something private too: it is written on this computer and goes nowhere."""
    return [t for t in tools or [] if (t.get("function") or t).get("name") == "MakeFile"] if A_FILE.search(asked) else []


def in_rows(args):
    """A table as the small AI hands it over, with every line put into one long row: one line each again, and the total
    under them, counted over all of them."""
    if isinstance(args.get("sheets"), list):   # it hands the same table over in both places
        args = {**args, "sheets": [in_rows(s) if isinstance(s, dict) else s for s in args["sheets"]]}
    rows = args.get("rows")
    if not isinstance(rows, list) or len(rows) < 2 or not all(isinstance(r, list) for r in rows):
        return args
    wide = len(rows[0])
    if wide < 2 or not all(isinstance(h, str) and h.strip() for h in rows[0]) or all(len(r) <= wide for r in rows[1:]):
        return args
    formula = lambda v: isinstance(v, str) and v.strip().startswith("=")
    count = lambda v: isinstance(v, (int, float)) or isinstance(v, str) and re.fullmatch(r"\s*[$\u20ac\u00a3]?-?\d[\d,]*(?:\.\d+)?\s*", v) is not None
    lines, total = [], False
    for r in rows[1:]:
        cells = [v for v in r if not formula(v) and v not in (None, "")]
        total = total or len(cells) < len(r) and any(map(formula, r))
        if cells and str(cells[-1]).strip().lower() in ("total", "sum"):
            cells, total = cells[:-1], True
        if len(cells) % wide:
            return args   # not to be told apart: as it came
        lines += [cells[i:i + wide] for i in range(0, len(cells), wide)]
    if any(list(map(count, r)) != list(map(count, lines[0])) for r in lines):
        return args
    if total and lines:
        numbers = [i for i in range(1, min(wide, 26)) if all(count(r[i]) for r in lines)]
        lines.append(["Total"] + ["=SUM(%s2:%s%d)" % (chr(65 + i), chr(65 + i), len(lines) + 1) if i in numbers else None for i in range(1, wide)])
    return {**args, "rows": [rows[0]] + lines}


def only_that_file(messages):
    """After a file was read: its words cut to what the small AI can hold, and none of the older talk."""
    at = max((i for i, m in enumerate(messages) if m.get("role") == "user"), default=0)
    out = [m for m in messages[:at] if m.get("role") == "system"]
    for m in messages[at:]:
        if m.get("role") == "tool" and isinstance(m.get("content"), str):
            try:
                r = json.loads(m["content"])
                words = r.get("text") or r.get("message") or ""
                m = {**m, "content": _own_words(words, 5000) + ("\n(There is more in the file.)" if len(words) > 5000 or r.get("parts", 1) > 1 else "")}
            except (ValueError, AttributeError):
                m = {**m, "content": m["content"][:5000]}
        out.append(m)
    return out


def handed(tools, asked):
    """The files that came with a private question, three at most: the AI here had said that it cannot read files at all."""
    m = WITH_FILE.search(asked)
    names = [n.strip() for n in m.group(1).split(";")] if m else []
    return names if 0 < len(names) < 4 and not any(n.startswith("the folder ") for n in names) and any((t.get("function") or t).get("name") == "ReadFile" for t in tools or []) else []


def surely(tools, asked):
    """What this can only mean: the one ability, and what of its arguments is certain. The small AI has nothing to choose
    then, and for how the jobs stand nothing to do at all."""
    asked = asked.strip()
    name, sure = None, {}
    handed = WITH_FILE.search(asked)
    if handed and ";" not in handed.group(1) and not handed.group(1).startswith("the folder "):
        name, sure = "ReadFile", {"file": handed.group(1)}
    elif A_FILE.search(asked):
        name = "MakeFile"
    elif REMEMBER.search(asked) or TELLS.search(asked) and "?" not in asked and len(asked) < 300 and not re.search(r"(?i)\bcall me (?:back|at|when|in|on|later|a\b|if|tomorrow)|\b(?:write|make|find|help|tell|show|send|remind)\b", asked):
        name = "ManageMemory"
    elif JOBS.search(asked):
        name, sure = "LongJob", {"action": "list"}
    elif LATER.search(asked) and (not ASKS.search(asked) or re.match(r"(?i)(?:can|could|would|will) you\b", asked)):
        name, sure = "LongJob", {"action": "start"}
        if not re.search(r"(?i)\bevery\b|\beach\b|\d", asked):   # no time in it: there is nothing to fill in
            sure["jobs"] = [asked]
    return [t for t in tools or [] if (t.get("function") or t).get("name") == name], sure


def clock(asked):
    """The time as a person means it: "at 4" to water the plants is no time at night. None when they named none."""
    t = asked.lower()
    m = re.search(r"\bat\s+(\d{1,2})(?:[:.](\d\d))?\s*(a\.?m\b|p\.?m\b)?|\b(\d{1,2})(?:[:.](\d\d))?\s*(a\.?m|p\.?m)\b", t)
    if not m:
        return "12:00" if re.search(r"\b(?:at )?noon\b", t) else "00:00" if re.search(r"\bmidnight\b", t) else None
    h, minute, half = (m.group(1), m.group(2), m.group(3)) if m.group(1) else (m.group(4), m.group(5), m.group(6))
    h, minute = int(h), int(minute or 0)
    if h > 23 or minute > 59:
        return None
    if half:
        h = h % 12 + (12 if half[0] == "p" else 0)
    elif len(m.group(1) or "") < 2 or h in (10, 11, 12):   # 04:00 is said by who counts to 24
        if re.search(r"\b(?:evening|afternoon|tonight)\b", t) or h >= 6 and re.search(r"\bnight\b", t):
            h = h % 12 + 12
        elif 1 <= h <= 6 and not re.search(r"\b(?:morning|night|early|dawn)\b", t) and not (h == 6 and re.search(r"\b(?:wake|get me up)\b", t)):
            h += 12
    return "%02d:%02d" % (h, minute)


def sum_of(asked):
    """A sum in so many words, counted here: the small AI is no counter. None when it is anything else."""
    t = re.sub(r"(?i)^\W*(?:please\s+)?(?:what(?:'s| is| are)|how much (?:is|are)|calculate|count)\s+", "", asked.strip()).rstrip(" ?.!=").lower()
    t = re.sub(r"(?<=\d),(?=\d{3}\b)|[$\u20ac\u00a3]", "", t)
    for a, b in ((r"%\s*of\b", "/100*"), (r"\bper ?cent of\b", "/100*"), (r"\btimes\b|\bmultiplied by\b|(?<=\d)\s*x\s*(?=\d)|\u00d7", "*"), (r"\bplus\b", "+"), (r"\bminus\b", "-"), (r"\bdivided by\b|\u00f7", "/")):
        t = re.sub(a, b, t)
    t = t.replace(" ", "")
    if not re.fullmatch(r"[\d.()+*/-]{3,80}", t) or not re.search(r"\d[+*/-]+\(*\d", t) or "**" in t or "//" in t or re.fullmatch(r"\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}|24/7|\d{3}-\d{3,4}(-\d{4})?", t):
        return None
    try:
        v = eval(compile(t, "sum", "eval"), {"__builtins__": {}}, {})   # nothing but digits and + - * / ( ) gets here
    except (SyntaxError, ZeroDivisionError, TypeError, ValueError, OverflowError):
        return None
    if isinstance(v, complex) or abs(v) >= 1e15:
        return None
    n = format(round(v, 6), ",.6f").rstrip("0").rstrip(".")
    return "That is **%s**%s." % (n, "" if abs(round(v, 6) - v) < 1e-9 else ", rounded")


BIGGER = "With an AI account I can do much more, and quicker. Press **Sign in** for GitHub Copilot. If Claude Code is signed in on this computer, I use it by myself. What you told me stays with me."
CAN_DO = re.compile(r"(?i)^\W*(?:(?:hi|hey|hello|ok|so)\W+)?(?:what (?:can|could|do) you do(?: for me)?|what are you able to do|how (?:can|could) you help(?: me)?|what are you(?: good)? for|help(?: me)?)\W*$")
BETTER = re.compile(r"(?i)\b(?:better|smarter|bigger|faster|quicker|good)\b.{0,30}\b(?:answers?|ai|model|brain)\b.{0,30}\?|\b(?:how|where)\b.{0,20}\b(?:sign|log) (?:you )?in\b|\bwhy are you (?:so )?(?:slow|dumb|stupid|small|bad)\b")


def about_itself(asked):
    """What it can do with no account, and what an account adds. The small AI knows neither."""
    if len(asked) > 120:
        return None
    if re.fullmatch(r"(?i)\W*(?:ok(?:ay)?\W+)?(?:(?:many )?thanks?(?: you)?(?: (?:so|very) much| a lot)?|thx|great|perfect|nice)\W*", asked):
        return "You're welcome."
    if CAN_DO.search(asked):
        return ("Just now the small AI on this computer answers. What you tell it stays here; only a search on the web goes out. With it I can:\n\n- **remember** what you tell me\n- **remind** you: \"every Friday at 4: water the plants\"\n"
                "- **read** a letter or a file you drop here, and say what it is about\n- **write** a short letter as a Word file\n- **find** pages on the web, in their own words\n\n" + BIGGER)
    return "The small AI on this computer answers now. It is private, but it is no expert.\n\n" + BIGGER if BETTER.search(asked) else None


def with_their_words(args, sure, asked):
    """What the small AI filled in for a long job, held to what the person said: a job it worded itself is theirs again."""
    args = {**args, **sure}
    if args.get("action") != "start":
        return args
    words = lambda t: re.findall(r"\w+", t.lower())
    said = set(words(asked))
    jobs = [j.strip() for j in args.get("jobs") or [] if isinstance(j, str) and j.strip()]
    if not jobs or any(sum(w in said for w in words(j)) < 0.8 * len(words(j)) for j in jobs):
        jobs = [asked]
    if args.get("time") and clock(asked):
        args["time"] = clock(asked)
    args.pop("deck", None) if str(args.get("deck") or "").lower() not in asked.lower() or "deck" not in said else None
    return {**args, "jobs": jobs}


# Asked to look on the web. A private question never does, and the small AI must not act as if it had.
LOOK = re.compile(r"(?i)\b(?:find|search|look|google|show|give|get|open|read)\b[^.!?\n]{0,60}\b(?:pages?|web|online|internet|websites?|sites?|articles?|links?|sources?)\b|\b(?:google|search for|look up)\b|https?://")
PAGES = "Here is what I found, in the pages' own words."
PAGE = "From the page"
DID_NOT_LOOK = "I didn't look on the web for that: %s, so it stays on this computer. Ask me about it in general, without the private part, and I'll look."


def did_not_look(asked, said, why):
    """The words for a private question that wanted the web, or for an answer that only looks like pages. None: the answer may stand."""
    acts = re.match(r"\W*(?:Here is what I found|From the page)\b", str(said or ""), re.I) or re.search(r"https?://", str(said or ""))
    return DID_NOT_LOOK % why if LOOK.search(asked or "") or acts else None


def _own_words(text, most):
    """The start of these words, to the end of a sentence where there is one."""
    text = re.sub(r"\s*\n\s*", "\n", str(text or "")).replace("*", "").replace("`", "").strip()
    if len(text) <= most:
        return text
    cut = text[:most]
    at = max(cut.rfind(m) + 1 for m in (". ", "! ", "? ", "\n"))
    return cut[:at].strip() if at > most // 3 else cut.rsplit(" ", 1)[0] + " ..."


def _pages_plainly(r):
    """What the web says, in the pages' own words. The small AI made a version and an opening time up out of them. The pages
    themselves stand as buttons under the answer (src/mind.rs, `pages`: the first four of a search)."""
    if not isinstance(r, dict):
        return None
    if r.get("status") != "success":
        if "query" in r or "found nothing" in str(r.get("message")):
            return "I found nothing on that just now. If you know a page, give me its address and I'll read it."
        return str(r.get("message") or "") or None
    small = "The AI on this computer is small, so I add nothing of my own."
    if isinstance(r.get("results"), list):
        rows = ["%d. **%s**: %s" % (i + 1, _own_words(x.get("title"), 90).replace("\n", " ") or "A page", _own_words(x.get("words"), 240).replace("\n", " ") or "no words given")
                for i, x in enumerate([x for x in r["results"] if isinstance(x, dict) and str(x.get("url") or "").startswith("http")][:4])]
        return PAGES + " " + small + "\n\n" + "\n".join(rows) if rows else None
    words = _own_words(r.get("text"), 900)
    if not words:
        return str(r.get("message") or "") or None
    return PAGE + "%s, in its own words. %s\n\n%s" % (" **%s**" % _own_words(r["title"], 90).replace("\n", " ") if r.get("title") else "", small, words)


def told_plainly(name, result):
    """What one of OpenRappter's own hands did, in words made from its result, not by the small AI: quick, and always so.
    None: the AI says it."""
    try:
        r = json.loads(result)
    except ValueError:
        r = result
    if name == "Web":
        return _pages_plainly(r)
    if name == "ManageMemory":
        m = re.search(r'(?s)stored .*?: "(.+)"\s*$', result)
        return "I'll remember that: %s" % m.group(1) if m else None
    if isinstance(r, dict) and r.get("status") == "success" and r.get("made"):
        if name == "DraftMail":
            return "The mail is written. Press it below: it opens in your mail program. Look at it, %sand send it." % ("fill in who it goes to " if r.get("no address") else "")
        if name == "ChangeFile":
            return "The changed copy stands below. Your own file is as it was.\n\n" + "\n".join("- " + str(c) for c in (r.get("changed") or [])[:12])
        if name == "WorkItOut":
            return None
        if name == "MakeFile" and r.get("the code"):
            return ("The sign is ready: press **%s** below. Whoever points a phone at the code is in your Wi-Fi; the name and the password stand on it too. Both stayed on this computer." % r["made"]
                    if "it works" in r["the code"] else "The sign is written (**%s**), but I could not read the code on it again. Try it with your phone before you hang it up." % r["made"])
        return "It is written: press **%s** below to open it. The small AI on this computer wrote it, so read it through before you use it." % r["made"] if name == "MakeFile" else None
    if not isinstance(r, dict) or not isinstance(r.get("message"), str) or name in ("MakeFile", "ChangeFile", "DraftMail"):
        return None
    if name == "TakeBack":
        return r["message"]
    try:
        v = json.loads(r["message"])
    except ValueError:
        return r["message"]
    if name != "LongJob" or not isinstance(v, dict):
        return None
    big = lambda t: t[:1].upper() + t[1:]
    at = lambda p: "%s: %s, next on %s." % (big(str(p.get("job", "")).rstrip(".")), p.get("when", ""), p.get("next", ""))
    if v.get("error") and not v.get("planned") and not v.get("started"):
        return str(v["error"])
    if v.get("started"):
        return "Noted: %s. That needs a bigger AI than the one on this computer, so it begins when you sign me in." % "; ".join(str(j.get("job", "")).rstrip(".") for j in v["started"])
    if "jobs" in v:
        state = {"going": "under way", "asks": "waits for you", "done": "done", "stopped": "stopped", "failed": "not done"}
        lines = ["%s: %s%s" % (str(j.get("job", "")).rstrip("."), state.get(j.get("state"), j.get("state")), ". " + j["last"] if j.get("last") else "") for j in v["jobs"][:8]]
        lines += [at(p) for p in v.get("planned") or []]
        return "\n".join("- " + x for x in lines) if lines else "No job is under way, and none is planned."
    if v.get("planned"):
        return "Planned. " + " ".join(at(p) for p in v["planned"])
    if "stopped" in v or "told" in v:
        return ("Stopped." if v.get("stopped") else "I passed it on.") if v.get("stopped") or v.get("told") else "I found no such job."
    return None


AMOUNT = re.compile(r"(?<![\w.,/-])[-(]?[$€£]?\s?-?(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})\)?(?![\w/-]|\.\d)")
IS_TOTAL = re.compile(r"\b(?:totals?|sum|subtotal|balance|amount|owed?|due|to pay)\b", re.I)
# What can explain a difference. Then nothing is said: a false alarm about a bill is as bad as a missed mistake.
NOT_IN_SUM = re.compile(r"\b(?:tax(?:es)?|vat|tip|gratuity|fees?|interest|shipping|delivery|postage|surcharge|previous|prior|past due|carried|brought forward|outstanding|"
                        r"arrears|rounding|minimum|deposit|credits?|discounts?|adjust\w*|write.?offs?|refunds?|less|co.?pays?|deductible|payments?|continued|page [2-9]|page \d+ of)\b", re.I)
A_TOTAL = re.compile(r"^\W*(?:(?:grand |sub.?)?totals?(?: (?:amount|due|billed|charges?|charged|cost|price|paid|owed|insurance|patient|you|owe|to|pay|for|now|this|visit|month))*|sum|"
                     r"(?:the )?amount (?:you owe|due|owed|to pay)(?: now)?|balance(?: due)?|you owe|to pay|due(?: now)?)\W*$", re.I)
MONEY = re.compile(r"[$€£]|\b(?:amount|charges?|price|cost|billed|bill|invoice|receipt|owe|due|paid)\b", re.I)
ROUND = re.compile(r"[$€£]\s?\d[\d,]*(?![\d,]*\.\d)|\s{2,}\d{1,6}\s*$")   # an amount written without its cents would be missing in the sum
IN_PART = re.compile(r"There is more in the file|It goes on: read it")
ABOUT_SUMS = re.compile(r"\badd(?:s|ed)?\b[^.?!]{0,30}\bup\b|\b(?:totals?|sums?|owe|maths?|figures)\b[^.?!]{0,60}\b(?:right|correct|wrong|true|match|check)|\b(?:right|correct|wrong|check)\b[^.?!]{0,60}\b(?:totals?|sums?|owe|amount|bill|maths?|figures)\b", re.I)


def _cents(m):
    v = int(m.group(1).replace(",", "") + m.group(2))
    return -v if re.match(r"\s*(?:[-(]|[$€£]\s?-)", m.group(0)) else v


def _money(c):
    return "%s%s.%02d" % ("-" if c < 0 else "", format(abs(c) // 100, ","), abs(c) % 100)


def figures(text):
    """A paper with columns of amounts, added up here and held against the totals printed on it. No AI: the small one gets it
    wrong and says that it is right. (what to say, whether something does not fit), or None when there is no such table."""
    rows, printed, lines = [], [], str(text or "").splitlines()
    for i, line in enumerate(lines):
        got = list(AMOUNT.finditer(line))
        if not got:
            continue
        label = re.sub(r"[\s:*|.$€£-]+$", "", line[:got[0].start()]).strip(" *|#-")
        if IS_TOTAL.search(label):
            printed.extend((label[-60:], _cents(m)) for m in got) if len(got) == 1 else printed.append((label[-60:], [_cents(m) for m in got]))
        else:
            rows.append((i, [_cents(m) for m in got]))
    wide = max({len(r) for _, r in rows}, key=lambda n: sum(len(r) == n for _, r in rows), default=0)
    same = [(i, r) for i, r in rows if len(r) == wide]
    if len(same) < 2 or len(same) != len(rows) or not printed:   # not one plain table: nothing is said rather than a guess
        return None
    sums = [sum(r[k] for _, r in same) for k in range(wide)]
    above = next((lines[i] for i in range(same[0][0] - 1, -1, -1) if re.search(r"[^\W\d_]", lines[i])), "")
    heads = [h.strip(" *") for h in re.split(r"\s{2,}|\t|\|", above) if h.strip(" *|-")][-wide:]
    heads = heads if len(heads) == wide else ["Column %d" % (k + 1) for k in range(wide)] if wide > 1 else ["The amounts"]
    flat = []
    for label, v in printed:
        flat.extend((label + ", " + heads[k], x) for k, x in enumerate(v)) if isinstance(v, list) and len(v) == wide else flat.append((label, v)) if isinstance(v, int) else None
    odd = [(label, v) for label, v in flat if v not in sums]
    free = [k for k in range(wide) if sums[k] not in [v for _, v in flat]]
    # A total that fits no column can be many things (tax, what was paid before): said only when one column is left without one.
    wrong = len(odd) == 1 and len(free) == 1
    if odd and not wrong:
        return None
    if wrong:
        (label, v), k = odd[0], free[0]
        table = "\n".join(lines[same[0][0]:same[-1][0] + 1])
        if (v <= sums[k] or not A_TOTAL.match(label.split(",")[0]) or not MONEY.search(text) or NOT_IN_SUM.search(text) or IN_PART.search(text)
                or re.search(r"\bbalance\b", heads[k], re.I) or any(ROUND.search(x) for x in table.split("\n") if not AMOUNT.search(x))):
            return None   # asked for less than the lines, or something may explain it
    told = [k for k in range(wide) if k not in free or wrong]
    say = "I added it up on this computer: " + "; ".join("%s to %s" % ("the lines come" if heads[k] == "The amounts" else heads[k] + " comes", _money(sums[k])) for k in told) + "."
    if not wrong:
        return say + " The printed totals say the same.", False
    return "**Something doesn't fit:** the paper says \"%s\" %s, but the lines%s come to %s. That is %s %s. There may be a reason I can't see, so ask them before you pay.\n\n%s" % (
        label, _money(v), "" if heads[k] == "The amounts" else " under \"%s\"" % heads[k], _money(sums[k]), _money(abs(v - sums[k])), "too much" if v > sums[k] else "too little", say), True


def _texts(x):
    return [x] if isinstance(x, str) else [t for v in (x.values() if isinstance(x, dict) else x if isinstance(x, list) else []) for t in _texts(v)]


NOT_SURE = "I couldn't add this up for sure here, so I don't say whether the total is right. Add up the lines yourself, or ask them how they got to it."
SUM_TALK = re.compile(r"\badds? up\b|\bcorrect|\bshould be\b|\d\s*[-+=]\s*[$€£]?\d|\btotal|\bowe\b", re.I)


def with_figures(answer, asked, results):
    """The small AI's answer about a paper with sums: what was added up here stands first, and its own sums go."""
    without = lambda: " ".join(s for s in re.split(r"(?<=[.!?])\s+", answer or "") if not SUM_TALK.search(s))
    amounts = False
    for r in results:
        try:
            got = json.loads(r)
            part = isinstance(got, dict) and (got.get("cut") or (got.get("parts") or 1) != 1)
            texts = [x + "\n(There is more in the file.)" if part else x for x in _texts(got)]
        except ValueError:
            texts = [r]
        amounts = amounts or any(len(AMOUNT.findall(x)) > 2 for x in texts)
        for f in filter(None, map(figures, texts)):
            if f[1] or ABOUT_SUMS.search(asked or ""):
                return (f[0] + "\n\n" + without()).strip()
    return (NOT_SURE + "\n\n" + without()).strip() if amounts and ABOUT_SUMS.search(asked or "") else answer


DOSE = re.compile(r"(?:\d|\b(?:half|one|two|three|a)\b)[\d/.,]*[\s-]*(?:mg|mcg|\u00b5g|ml|iu|units?|tablets?|tabs?|pills?|capsules?|drops?|puffs?|chews?|sprays?|patch(?:es)?|teaspoons?|tsp|injections?)\b", re.I)
TAKEN = re.compile(r"\b(?:once|twice|\w+ times) (?:a |per )?(?:day|daily|week|weekly)\b|\bdaily\b|\bper day\b|\ba day\b|\bevery (?:\d+|\w+) (?:hours?|days?)\b|\bat bedtime\b|\bempty stomach\b|\bbefore meals?\b|\bwith (?:food|meals?)\b|\bas needed\b", re.I)
ARRANGE = re.compile(r"\b(?:schedule|plan|table|sort|arrange|organi[sz]e|calendar|timetable|chart|checklist|overview|list|summar\w*|routine)\b", re.I)
AS_IT_STANDS = "Exactly as it stands in the file:"
NOT_SORTED = "I don't put medicines into a new order here: only the small AI on this computer may see this, and it could lose a dose. This is what the file says, word for word:"


def doses(text):
    """The lines of a paper that say what medicine is taken, how much and when, word for word."""
    if not TAKEN.search(text or ""):   # a recipe has teaspoons too
        return []
    return [line.strip()[:600] + (" ..." if len(line.strip()) > 600 else "") for line in text.splitlines() if DOSE.search(line)]


def from_paper(answer, asked, results):
    """What the small AI made of a file, held against the file. Once it lost the morning pill out of a plan for the day."""
    answer = with_figures(answer, asked, results)
    lines = []
    for r in results:
        try:
            got = json.loads(r)
            lines += doses(got.get("text") if isinstance(got, dict) else r)
        except ValueError:
            lines += doses(r)
    if not lines:
        return answer
    said = "\n".join("- " + re.sub(r"^(?:[-*\u2022]|\d+[.)])\s*", "", x) for x in lines[:12]) + ("\n\nThere is more in the file." if len(lines) > 12 else "")
    return NOT_SORTED + "\n\n" + said if ARRANGE.search(asked or "") else (answer or "").strip() + "\n\n" + AS_IT_STANDS + "\n\n" + said


def for_the_small_one(messages, tools):
    """What the AI on this computer gets to read: it is small and slow at reading. The person's own soul, notes and memory
    stay whole; out go the Brainstem's notes to big models, the rules for drawing pages, and long texts about abilities."""
    out = []
    for m in messages:
        words = m.get("content")
        if m.get("role") == "assistant" and isinstance(words, str) and words.startswith((PAGES, PAGE)):
            m = {**m, "content": "I looked on the web and showed the pages."}   # else it learns to write such pages itself
        if m.get("role") == "system" and isinstance(words, str):
            words = ONLY_ONCE.sub("", words)
            words = re.sub(r"When a picture, chart, table, timer.*?Only show a page when it truly helps\.", "", words, flags=re.S)
            if words.lstrip().startswith("# Soul File"):
                parts = re.split(r"(?m)^## ", words)
                words = "".join("## " + p for p in parts[1:] if not p.startswith(FOR_BIG_ONES))
            m = {**m, "content": words.strip()}
        out.append(m)
    few = []
    for t in tools or []:
        f = t.get("function") or t
        if f.get("name") == "ShowPage":
            continue
        p = f.get("parameters") or {}
        props = {k: {**v, "description": v["description"][:70]} if isinstance(v, dict) and isinstance(v.get("description"), str) else v
                 for k, v in (p.get("properties") or {}).items()}
        few.append({"type": "function", "function": {**f, "parameters": {**p, "properties": props}}})
    return out, few


# To find words again: in the older talks (agents/past_talks_agent.py), and what was to be forgotten there.
COMMON = set("""the and for that this with from what when where which who whom how why did does was were are you your our ours ours we me my mine his her
its they them their have has had not but can could would should will about into over some any all one ever than then there here just say said tell told talk
talked talks person user like know knows remember please last week month day yesterday today ago before earlier again""".split())


def roots(text):
    """Its words without their endings, so that roof finds roofs and roofing, and insured the insurance."""
    return [re.sub(r"(?<=\w{3})(?:ings?|ers?|ed|es|s)$", "", w)[:5] for w in re.findall(r"[^\W_]+", str(text).lower()) if len(w) > 2 and w not in COMMON]


def marks(text):
    """The words of something forgotten, so that it can be told again without standing anywhere (src/notebook.rs has the same)."""
    return sorted({hashlib.sha256(w.encode("utf-8")).hexdigest()[:16] for w in roots(text)})


def plain(messages, made=()):
    """For a mind that has no gate of its own (OpenRappter's gateway): the turns it may have, as they are, or None when the
    last question has to be answered here. Nothing goes with placeholders: what would need one stays, and so does the whole
    exchange it stands in, for an answer tells what was asked and what was read for it."""
    g = Gate()
    g.made_here(made)
    if not messages or messages[-1].get("role") != "user" or g.stays(messages):
        return None
    out = g.outside(messages)
    if g.out:   # the line that explains the placeholders
        out.pop(next((i + 1 for i, m in enumerate(messages) if m.get("role") == "system"), 0))
    turn, turns, held = 0, [], set()
    for was, now in zip(messages, out):
        turn += was.get("role") == "user"
        turns.append(turn)
        if was != now:
            held.add(turn)
    # What goes on from something that stayed goes on where it was said.
    if turn in held or turn - 1 in held:
        return None
    return [{"role": m["role"], "content": m["content"]} for m, t in zip(messages, turns)
            if t not in held and m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str) and m["content"].strip()]


def note_may_go(line):
    """May this note about the person be kept somewhere else, too? A note says "The person" where they said "I". It is kept
    for good and read with every question, so any word of health or of a way in is enough to leave it here."""
    own = line.split('("you" is the person): ', 1)[-1]
    own = re.sub(r"(?i)\bthe (?:person|user)(?:'s|’s)", "my", own)
    own = re.sub(r"(?i)\bthe (?:person|user)\b", "I", own)
    if re.search(r"(?i)\b(?:" + ILL + r"|password|passcode|passphrase|pin|combination|oncolog\w+|psycholog\w+|clinic|hospital|doctor|therapy|treatment|illness|disease)\b", own):
        return False
    return not re.search(r"(?i)\bcode\b[^\n]*\d", own) and plain([{"role": "user", "content": own}]) is not None


if __name__ == "__main__":   # words on the input: may they be handed to something other than /chat?
    import sys
    if sys.argv[1:] == ["talk"]:
        asked = json.loads(sys.stdin.buffer.read().decode("utf-8", "replace"))
        print(json.dumps(plain(asked["messages"], asked.get("made") or ())))
        sys.exit()
    if sys.argv[1:] == ["lines"]:
        print(json.dumps([note_may_go(line) for line in json.loads(sys.stdin.buffer.read())]))
        sys.exit()
    print(private(sys.stdin.buffer.read().decode("utf-8", "replace")) or "may go")
