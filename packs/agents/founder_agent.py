"""founder_agent.py: holds the idea. Hatches a one-sentence pitch into an idea sheet and answers questions about it.

action=hatch turns a one-sentence pitch in plain words ("A <product> for <who> that ...", "Match <who> with
<providers> by ...", "A website where <who> <do what>", "We bake ...") into an idea sheet: what kind of business it
is (service, marketplace, physical product, content or software), name, product, audience, promise and the main thing
it is about, in <home>/memory/idea.json. action=answer answers from that sheet and from
what the founder told it (action=tell); anything it does not know goes to "ask the founder", never guessed.
Standard library only.
"""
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
    "name": "@openrappter/founder_agent",
    "version": "1.0.0",
    "display_name": "Founder",
    "description": "Hatches a one-sentence pitch into an idea sheet, answers like the founder from it, and asks when unsure.",
    "author": "OpenRappter",
    "category": "business",
    "tags": ["idea", "company", "founder"],
    "requires_env": [],
    "example_call": "Hatch: a reading list for book clubs that picks the next book by vote.",
}

STOP = set("a an the and or but of to in on at for with from by is are was were be it its this that what who how "
           "why when where do does did can will would should your our my their which".split())


def words(t):
    return {w for w in re.findall(r"[a-z0-9][a-z0-9'-]*", t.lower()) if w not in STOP}


def path(home):
    return os.path.join(home or os.getcwd(), "memory", "idea.json")


def save(home, idea):
    os.makedirs(os.path.dirname(path(home)), exist_ok=True)
    with open(path(home), "w", encoding="utf-8") as f:
        json.dump(idea, f, indent=1, ensure_ascii=False)


def load(home):
    with open(path(home), encoding="utf-8") as f:
        return json.load(f)


KINDS = ("service", "marketplace", "physical product", "content", "software")
# Words that point at each kind of business; the highest score wins and ties go to the earlier kind in TIE_ORDER.
SIGNALS = {
    "marketplace": {"match": 3, "matches": 3, "matching": 3, "matchmaking": 3, "connect": 3, "connects": 3, "pair": 2,
                    "pairs": 2, "marketplace": 4, "listings": 2, "hire": 2, "vetted": 2, "buyers": 2, "sellers": 2,
                    "hosts": 1, "renters": 2, "sitters": 1, "freelancers": 2, "providers": 2, "between": 1, "rent": 3, "lend": 2, "swap": 2, "borrow": 2, "neighbors": 1,
                    "babysitter": 1, "babysitters": 1},
    "service": {"tutoring": 3, "tutor": 2, "tutors": 2, "lessons": 3, "coaching": 3, "coach": 2, "cleaning": 3,
                "walking": 3, "detailing": 3, "grooming": 3, "repair": 3, "repairs": 3, "consulting": 3, "catering": 3, "service": 2,
                "services": 2, "classes": 2, "class": 2, "therapy": 3, "salon": 3, "massage": 3, "training": 2,
                "photography": 3, "babysitting": 3, "landscaping": 3, "mowing": 3, "moving": 2, "bookkeeping": 3,
                "agency": 3, "studio": 2, "workshop": 2, "workshops": 2, "appointments": 2, "appointment": 2, "visits": 2},
    "physical product": {"cake": 3, "cakes": 3, "cupcakes": 3, "cookies": 3, "bread": 3, "bakery": 3, "candles": 3,
                         "soap": 3, "soaps": 3, "jewelry": 3, "shirts": 3, "t-shirts": 3, "mugs": 3, "furniture": 3,
                         "coffee": 2, "tea": 2, "jam": 3, "sauce": 3, "kits": 2, "kit": 2, "box": 2, "boxes": 2,
                         "handmade": 3, "wallets": 3, "collars": 3, "leather": 2, "pottery": 2, "ceramics": 2, "pre-order": 3, "preorder": 3, "pre-orders": 3, "pickup": 2, "ship": 2,
                         "shipping": 2, "bake": 3, "bakes": 3, "sell": 1, "sells": 1, "meals": 2, "pies": 3, "plants": 2,
                         "clothing": 3, "toys": 3, "bottles": 2, "backpacks": 3, "stickers": 2, "prints": 2},
    "content": {"podcast": 4, "newsletter": 4, "youtube": 4, "channel": 2, "blog": 4, "zine": 4, "magazine": 4,
                "episodes": 3, "videos": 3, "video": 2, "course": 3, "ebook": 4, "podcasts": 4, "newsletters": 4, "comic": 4, "comics": 4,
                "guide": 2, "guides": 2, "series": 2, "articles": 3, "essays": 3, "recipes": 2, "tiktok": 3, "show": 1},
    "software": {"app": 1, "apps": 1, "cli": 4, "api": 4, "sdk": 4, "plugin": 4, "extension": 4, "saas": 4,
                 "dashboard": 3, "tracker": 3, "tracks": 2, "track": 2, "bot": 3, "chatbot": 4, "script": 3,
                 "software": 4, "tool": 2, "planner": 2, "journal": 1, "website": 1, "platform": 1, "automatically": 2,
                 "syncs": 3, "integrates": 3, "github": 4, "open-source": 4, "library": 1, "editor": 2, "database": 3,
                 "spreadsheet": 2, "reminders": 2, "notifications": 2, "game": 3, "builds": 1, "predicts": 1, "picks": 1},
}
TIE_ORDER = ("marketplace", "physical product", "content", "service", "software")
# Not the thing itself: adjectives and frame words dropped when picking out nouns.
SOFT = set("vetted local custom handmade small new online simple easy best great affordable cheap premium fresh "
           "weekly daily monthly busy first own shared internal private free smart personal mobile "
           "digital virtual modern better pre-order preorder home-made homemade quick tiny little nearby trusted friendly".split())
FRAME = set("website site app platform service place page shop store marketplace business company startup".split())
MATCH_VERBS = r"match(?:es)?|connect(?:s)?|pair(?:s)?|link(?:s)?|introduce(?:s)?"
P_FOR = re.compile(r"^\s*(?:an?\s+|the\s+)?(?P<product>.+?)\s+for\s+(?P<who>.+?)(?:\s+(?:that|which|who|to)\s+(?P<does>.+?))?\s*[.!]?\s*$", re.I)
P_MATCH = re.compile(rf"^\s*(?:(?:an?\s+)?(?:\w+\s+)?(?:that|which|to)\s+)?(?P<verb>{MATCH_VERBS})\s+(?P<who>.+?)\s+(?:with|to)\s+"
                     r"(?P<supply>.+?)(?:\s+(?:by|based on|on|for)\s+(?P<by>.+?))?\s*[.!]?\s*$", re.I)
P_WHERE = re.compile(r"^\s*(?:an?\s+|the\s+)?(?P<frame>[\w-]+(?:\s+[\w-]+){0,3})\s+(?:where|in which|that lets|letting|so)\s+"
                     r"(?P<rest>.+?)\s*[.!]?\s*$", re.I)
P_THAT = re.compile(r"^\s*(?:an?\s+|the\s+)?(?P<product>[^,]+?)\s+(?:that|which)\s+(?P<does>.+?)\s*[.!]?\s*$", re.I)
P_WE = re.compile(r"^\s*(?:i|we)(?:'ll| will| would| want to)?\s+(?P<rest>.+?)\s*[.!]?\s*$", re.I)


def tokens(t):
    return re.findall(r"[A-Za-z][A-Za-z'-]*", t)


# "etsy for pottery", "uber for lawn mowing": a known two-sided business named as the model.
BRANDS = set("uber airbnb etsy fiverr doordash tinder upwork taskrabbit zillow ebay craigslist rover thumbtack "
             "instacart grubhub lyft turo vrbo poshmark depop".split())
P_LIKE = re.compile(r"^\s*(?:an?\s+|the\s+|like\s+)?(?P<brand>\w+)\s+(?:but\s+)?for\s+(?P<what>.+?)\s*[.!?]*\s*$", re.I)


def analogy(pitch):
    m = P_LIKE.match(pitch)
    return m if m and m["brand"].lower() in BRANDS else None


def kind_of(pitch):
    """Which kind of business the pitch is: service, marketplace, physical product, content or software."""
    if analogy(pitch):
        return "marketplace", {k: int(k == "marketplace") for k in KINDS}
    low = [w.lower() for w in tokens(pitch)]
    score = {k: sum(SIGNALS[k].get(w, 0) for w in low) for k in KINDS}
    best = max(TIE_ORDER, key=lambda k: (score[k], -TIE_ORDER.index(k)))
    return (best if score[best] > 0 else "software"), score


def noun_phrase(text):
    """The first noun phrase in text ("vetted local math tutors by budget" -> "math tutors"), soft adjectives dropped."""
    out = []
    for w in tokens(re.split(r"[,;:(]", text)[0]):
        lw = w.lower()
        if lw in STOP or lw in ("by", "based", "via", "using", "plus", "and", "about", "over", "into", "up", "near"):
            if out:
                break
            continue
        if lw in SOFT:
            continue
        out.append(lw)
        if len(out) == 3:
            break
    return " ".join(out)


def singular(w):
    if w.endswith("men") and len(w) > 4:
        return w[:-3] + "man"
    if w.endswith("ies") and len(w) > 4:
        return w[:-3] + "y"
    if w.endswith(("ches", "shes", "sses", "xes")):
        return w[:-2]
    if w.endswith("s") and not w.endswith(("ss", "us", "is")):
        return w[:-1]
    return w


def split_who(rest):
    """'customers pre-order birthday cakes' -> ('customers', 'pre-order birthday cakes')."""
    ws = rest.split()
    for i, w in enumerate(ws[:4]):
        lw = w.lower().strip(",")
        if lw.endswith("s") or lw in ("people", "anyone", "everyone", "children", "folks"):
            if i + 1 < len(ws) and not ws[i + 1].lower().endswith("s"):
                return " ".join(ws[:i + 1]), " ".join(ws[i + 1:])
            if i + 1 < len(ws):
                return " ".join(ws[:i + 1]), " ".join(ws[i + 1:])
    return "people who need it", rest


def obj_of(clause):
    """The thing a verb phrase is about: 'pre-order birthday cakes and pick a time' -> 'birthday cakes'."""
    ws = tokens(clause)
    return noun_phrase(" ".join(ws[1:])) if len(ws) > 1 else noun_phrase(clause)


TASK = re.compile(r"^\s*(?:please\s+)?(?:check|fix|find|run|test|debug|review|read|scan|look at|go through|summari[sz]e|analy[sz]e|clean up|refactor)\b"
                  r".*\b(?:my|the|this|our)\s+(?:\w+\s+)?(?:project|code|repo|repository|folder|directory|files?|tests?|app|script)\b", re.I)


PEOPLE = {"people", "anyone", "everyone", "children", "folks", "kids", "staff", "teams", "me", "us", "families"}
VERB_START = re.compile(r"^\s*(?:start(?:ing)?\s+(?:an?\s+)?|open(?:ing)?\s+(?:an?\s+)?)?(?:sell(?:ing)?|rent(?:ing)?(?:\s+out)?|make|making|bake|baking|"
                        r"offer(?:ing)?|run(?:ning)?|lend(?:ing)?|teach(?:ing)?|start(?:ing)?|open(?:ing)?)\s+(?P<rest>.+)$", re.I)


def is_task(pitch):
    """A request to do something to your own files ("Check the python project in proj"), not a product idea."""
    return bool(TASK.match(pitch))


def parse(pitch):
    p = " ".join(pitch.split()).strip()
    p = p.rstrip("?!. ")
    am = analogy(p)
    if am:
        sup = noun_phrase(am["what"]) or am["what"].lower()
        if sup.endswith("ing"):
            sup += " pros"
        return {"product": f"{am['brand'].capitalize()} for {am['what']}", "audience": "people who need it",
                "promise": f"connects customers with {am['what']} the way {am['brand'].capitalize()} does", "focus": sup, "supply": sup}
    p = re.sub(r"^[A-Z][A-Za-z0-9]+:\s+", "", p)  # "TutorMatch: we match ..." -> "we match ..."
    p = re.sub(r"^(?:i|we)\s+(?=(?:%s)\b)" % MATCH_VERBS, "", p, flags=re.I)
    pm = re.match(r"^\s*(?P<who>.+?)\s+(?:get|are|will be)\s+(?:matched|connected|paired)\s+(?P<rest>(?:with|to)\s+.+)$", p, re.I)
    if pm:
        p = f"Match {pm['who']} {pm['rest']}"
    m = P_MATCH.match(p)
    if m:
        who, supply, by = m["who"].strip(), m["supply"].strip(), (m["by"] or "").strip()
        sup = noun_phrase(supply) or "providers"
        verb = m["verb"].lower()
        verb = verb if verb.endswith("s") else verb + ("es" if verb.endswith(("ch", "sh")) else "s")
        promise = f"{verb} {who} with {supply}" + (f" by {by}" if by else "")
        return {"product": f"{sup} matching", "audience": who, "promise": promise, "focus": sup, "supply": sup,
                "criteria": [c.strip() for c in re.split(r",|and", by) if c.strip()]}
    m = P_WHERE.match(p)
    if m and m["frame"].split()[-1].lower() in FRAME:
        who, does = split_who(m["rest"])
        framed = [w for w in noun_phrase(m["frame"]).split() if w not in FRAME]
        obj = obj_of(does)
        focus = obj if obj and obj.split()[-1] not in GENERIC else " ".join(framed) or obj
        return {"product": f"{m['frame'].lower()} for {focus}" if focus else m["frame"].lower(), "audience": who,
                "promise": f"lets {who} {does}", "focus": focus}
    m = P_WE.match(p)
    vm = VERB_START.match(m["rest"] if m else p)
    if vm:
        rest = vm["rest"]
        who = re.search(r"\b(?:for|to)\s+(.+)$", rest, re.I)
        focus = noun_phrase(re.split(r"\s+(?:for|to)\s+", rest)[0])
        verb = (m["rest"] if m else p).split()[0].lower()
        promise = (verb if verb.endswith("s") else verb + "s") + " " + " ".join((m["rest"] if m else p).split()[1:]) if m else p
        return {"product": focus or rest, "audience": who[1] if who else "people who need it", "promise": promise, "focus": focus}
    if m:
        rest = m["rest"]
        who = re.search(r"\bfor\s+(.+?)(?:\s+(?:that|who|at|on|by|with)\b|$)", rest, re.I)
        first, *more = rest.split()
        return {"product": obj_of(rest) or rest, "audience": who[1].strip() if who else "people who need it",
                "promise": (first if first.lower().endswith("s") else first + "s") + " " + " ".join(more), "focus": obj_of(rest)}
    m = P_FOR.match(p)
    if m and not re.match(rf"^(?:{MATCH_VERBS})\b", m["product"], re.I) and len(m["product"].split()) <= 6:
        product, does = m["product"].strip().rstrip("."), (m["does"] or "").strip().rstrip(".")
        who, _, about = m["who"].strip().rstrip(".").partition(" about ")
        who, _, where = who.partition(" where ")
        if where:
            w_who, w_does = split_who(where)
            return {"product": f"{product} for {who}", "audience": w_who, "promise": f"lets {w_who} {w_does}",
                    "focus": " ".join(w for w in noun_phrase(product).split() if w not in FRAME) or noun_phrase(product)}
        head = (noun_phrase(who).split() or [""])[-1]
        if not (head.endswith("s") or head in PEOPLE) or (head.endswith(("ies", "tions", "ments", "ings", "files", "parts"))
                                                          and head not in PEOPLE | {"families", "communities", "charities", "companies"}):
            topic = noun_phrase(who)
            return {"product": f"{product} for {who}", "audience": "people who need it", "promise": does,
                    "focus": " ".join((topic.split() + [w for w in noun_phrase(product).split() if w not in FRAME])[-3:])}
        got = {"product": product + (f" about {about}" if about else ""), "audience": who, "promise": does,
               "focus": " ".join(w for w in noun_phrase(product).split() if w not in FRAME) or noun_phrase(product) or product.lower()}
        sm = re.match(rf"^(?:{MATCH_VERBS})\s+(?:(?P<who>.+?)\s+with\s+)?(?P<supply>.+?)(?:\s+(?:by|based on)\s+(?P<by>.+))?$", does, re.I)
        if sm:
            got["supply"] = noun_phrase(sm["supply"])
            got["criteria"] = [c.strip() for c in re.split(r",|\band\b", sm["by"] or "") if c.strip()]
        return got
    m = P_THAT.match(p)
    if m and len(m["product"].split()) <= 5:
        return {"product": m["product"].strip(), "audience": "people who need it", "promise": m["does"].strip().rstrip("."),
                "focus": noun_phrase(m["product"]) or m["product"].lower()}
    focus = " ".join(w for w in noun_phrase(p).split() if w not in FRAME) or noun_phrase(p)
    return {"product": focus or p.rstrip("."), "audience": "people who need it", "promise": p.rstrip("."), "focus": focus}


GENERIC = {"time", "pickup", "slot", "date", "order", "orders", "pre-order", "pre-orders", "thing", "things", "way"}
ACRONYM = {"cli", "api", "sdk", "ai", "crm", "seo", "sat", "act", "gre", "diy"}
FORMATS = ("podcast", "newsletter", "youtube", "channel", "blog", "ebook", "zine", "magazine", "course", "comic", "series", "show", "book")


GENERIC_PARTS = {"pro", "pros", "item", "items", "thing", "things", "stuff", "people", "service", "services"}
ROLES = {"Match", "Pro", "Pros", "Service", "Services", "Hub", "App", "Marketplace", "Platform", "Nearby"}


def camel(parts):
    return "".join(w.upper() if w in ACRONYM else "".join(x[:1].upper() + x[1:] for x in w.split("-")) for w in parts if w)


def name_problems(name):
    """What makes a hatched name read badly: too long, too many parts, a part twice, two role words, a filler word."""
    parts = re.findall(r"[A-Z]{2,}(?=[A-Z][a-z]|$)|[A-Z][a-z']*|[a-z']+|\d+", name)
    out = []
    if not name or len(name) > 18:
        out.append("long")
    if len(parts) > 3:
        out.append("parts")
    if len({p.lower() for p in parts}) < len(parts):
        out.append("repeated")
    if sum(p in ROLES for p in parts) > 1:
        out.append("doubled role")
    if any(p.lower() in GENERIC_PARTS | {"egg"} for p in parts):
        out.append("filler")
    return out


def hatch(pitch, name=""):
    kind, score = kind_of(pitch)
    got = parse(pitch)
    focus = got["focus"].split() or ["item"]
    if kind == "marketplace" and not got.get("supply"):
        mm = re.search(rf"\b(?:{MATCH_VERBS})\b.*\b(?:with|and|to)\s+(.+)$", got["promise"], re.I)
        got["supply"] = (noun_phrase(mm[1]) if mm else "") or " ".join(w for w in focus if w not in FRAME) or " ".join(focus)
    thing = singular(got.get("supply", "").split()[-1] if got.get("supply") else (focus[0] if kind == "software" else focus[-1]))
    if not name:
        if kind == "marketplace":
            sw = [w for w in (got.get("supply") or " ".join(focus)).split() if w not in GENERIC_PARTS]
            nouns = [w for w in sw if not w.endswith("ing")] or sw or [thing]
            head = singular(nouns[-1])
            cands = [[head, "match"]] + ([[sw[0], "match"]] if sw and sw[0] != head else []) + [[head, "nearby"]]
            if head in ("space", "gear", "spot", "room") and len(sw) > 1:
                cands.insert(0, [sw[-2], head, "match"])
        elif kind == "software":
            parts = focus[:2]
            if len(focus) == 1 and focus[0] in ("cli", "app", "bot", "tool", "api", "extension", "plugin", "script"):
                parts = (obj_of(got["promise"]).split() or [""])[:1] + focus
                thing = singular(parts[0] or thing)
        elif kind == "content":
            low = [w.lower() for w in tokens(got["pitch"] if "pitch" in got else pitch)]
            idx = next((i for i, w in enumerate(low) if w in FORMATS), None)
            while idx is not None and idx + 1 < len(low) and low[idx + 1] in FORMATS:
                idx += 1
            fmt = low[idx] if idx is not None else focus[-1]
            rest = [w for w in low[idx + 1:] if w not in FORMATS] if idx is not None else []
            while rest and rest[0] in ("about", "on", "reviewing", "covering", "of", "for", "that", "with"):
                rest = rest[1:]
            about = re.search(r"\babout\s+(.+)$", " ".join(rest))
            topic = noun_phrase(about[1]) if about else noun_phrase(" ".join(rest))
            if not topic and idx:
                skip = STOP | SOFT | {"i", "we", "want", "start", "starting", "launch", "make", "new"}
                topic = " ".join([w for w in low[:idx] if w not in skip][-2:])
            tw = topic.split()[-2:] if topic else (noun_phrase(got["audience"]).split() or [""])[-1:]
            cands = [tw + [fmt], tw, tw[-1:] + [fmt]]
            thing = fmt
        else:
            parts = [w for w in focus if w not in FRAME][-2:] or focus[-2:]
        if kind not in ("marketplace", "content"):
            cands = [parts, parts[-1:]]
        names = [camel(c) for c in cands if camel(c)]
        name = next((n for n in names if not name_problems(n)), min(names, key=lambda n: len(name_problems(n)), default="Egg"))
    opts = re.search(r"\b(?:choose|chooses|pick|picks|select|selects)\s+(?:a|an|the|their|your)?\s*(.+?)(?:\s+(?:at|from|on|in|for)\b.*)?$",
                     " ".join(pitch.split()).rstrip(".!"), re.I)
    options = []
    for o in re.split(r",\s*|\s+and\s+", opts[1]) if opts else []:
        w = (tokens(o) or [""])[-1].lower()
        if w and w not in ("time", "date", "slot", "day") and w not in options:
            options.append(w)
    has_shop = bool(re.search(r"\b(?:our|my)\s+(?:\w+\s+)?(?:shop|store|bakery|cafe|restaurant|studio|salon|storefront)\b|\bat\s+our\s+\w+", pitch, re.I))
    return {"pitch": " ".join(pitch.split()), "kind": kind, "options": options[:5], "has_shop": has_shop, "kind_scores": score, "name": name, "product": got["product"],
            "audience": got["audience"], "promise": got["promise"], "thing": thing, "focus": " ".join(focus),
            "supply": got.get("supply", ""), "criteria": got.get("criteria", []), "facts": [], "open_questions": [
                "Who will pay for it, and how much?", "What does it do on day one that nothing else does?",
                "How will the first ten users hear about it?"]}


def answer(idea, question):
    sheet = {"what is it": f"{idea['name']} is a {idea['product']} for {idea['audience']}.",
             "who is it for": f"It is for {idea['audience']}.",
             "what does it do": f"It {idea['promise']}." if idea["promise"] else ""}
    q = question.lower()
    for pattern, key in ((r"\bwho\s+(is\s+(it|this)|it.s)\s+for\b|\baudience\b", "who is it for"),
                         (r"\bwhat\s+(does\s+(it|this)|can\s+it)\s+do\s*\??$", "what does it do"), (r"\bwhat\s+is\s+(it|this)\b", "what is it")):
        if re.search(pattern, q) and sheet[key]:
            return {"question": question, "answer": sheet[key]}
    facts = [v for v in sheet.values() if v] + idea.get("facts", [])
    qw = words(question)
    best = max(facts, key=lambda f: len(qw & words(f)), default="")
    if best and len(qw & words(best)) / (len(qw) or 1) >= 0.5:
        return {"question": question, "answer": best}
    return {"question": question, "answer": None, "ask_the_founder": question}


class FounderAgent(BasicAgent):
    def __init__(self):
        self.name = "Founder"
        self.metadata = {
            "name": self.name,
            "description": ("Holds the company idea. action=hatch with 'pitch' (one sentence) makes the idea sheet; "
                            "action=tell adds a fact the founder said; action=answer answers 'question' from the sheet "
                            "or returns ask_the_founder; action=sheet returns the sheet."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["hatch", "tell", "answer", "sheet"]},
                "pitch": {"type": "string"}, "name": {"type": "string"},
                "text": {"type": "string"}, "question": {"type": "string"}},
                "required": ["action"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="sheet", pitch="", name="", text="", question="", home=None, **kwargs):
        try:
            if action == "hatch":
                idea = hatch(pitch, name)
                save(home, idea)
                result = idea
            else:
                idea = load(home)
                if action == "tell":
                    idea["facts"].append(" ".join(text.split()))
                    save(home, idea)
                    result = {"facts": idea["facts"]}
                elif action == "answer":
                    result = answer(idea, question)
                else:
                    result = idea
        except FileNotFoundError:
            result = {"error": "No idea hatched yet: run action=hatch with a one-sentence pitch."}
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
