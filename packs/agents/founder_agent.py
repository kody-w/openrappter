"""founder_agent.py: holds the idea. Hatches a one-sentence pitch into an idea sheet and answers questions about it.

action=hatch turns "A <product> for <who> that <does what>" into an idea sheet (name, product, audience, promise,
the main thing it keeps track of) in <home>/memory/idea.json. action=answer answers from that sheet and from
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
PITCH = re.compile(r"^\s*(?:an?\s+|the\s+)?(?P<product>.+?)\s+for\s+(?P<who>.+?)(?:\s+(?:that|which|who|to)\s+(?P<does>.+?))?\s*[.!]?\s*$", re.I)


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


def hatch(pitch, name=""):
    m = PITCH.match(pitch.strip())
    product = (m["product"] if m else pitch).strip().rstrip(".")
    who = (m["who"] if m else "people who need it").strip().rstrip(".")
    does = ((m["does"] or "") if m else "").strip().rstrip(".")
    nouns = [w for w in re.findall(r"[A-Za-z]+", product) if w.lower() not in STOP]
    thing = (nouns[0] if nouns else "item").lower()
    name = name or "".join(w.capitalize() for w in nouns[:2]) or "Egg"
    return {"pitch": pitch.strip(), "name": name, "product": product, "audience": who, "promise": does,
            "thing": re.sub(r"s$", "", thing), "facts": [], "open_questions": [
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
