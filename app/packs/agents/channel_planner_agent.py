"""channel_planner_agent.py: picks launch channels and drafts a post for each, adapted to the project.

Drafts are built only from the README (name, tagline, features) plus any extra claims you give it. Every
sentence that states a fact is also returned in "claims", so a fact checker can mark each one verified or not
before anything is posted. Standard library only.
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
    "name": "@openrappter/channel_planner_agent",
    "version": "1.0.0",
    "display_name": "Channel Planner",
    "description": "Picks launch channels and drafts a Show HN, Product Hunt, X thread and Reddit post from your README.",
    "author": "OpenRappter",
    "category": "marketing",
    "tags": ["launch", "marketing", "copywriting"],
    "requires_env": [],
    "example_call": "Draft a Show HN post for my project.",
}

CHANNELS = {
    "hn": {"name": "Show HN", "rule": "Plain and technical; say what it is and why you built it. No hype words.",
           "best_time": "weekday 08:00 US Pacific"},
    "ph": {"name": "Product Hunt", "rule": "A one-line tagline, three short benefit lines, a maker comment.",
           "best_time": "00:01 US Pacific"},
    "x": {"name": "X thread", "rule": "A hook, one feature per post, a link last.", "best_time": "weekday 09:00 local"},
    "reddit": {"name": "Reddit", "rule": "Post where it fits the community's rules; lead with the problem, not the product.",
               "best_time": "weekday morning US"},
    "local": {"name": "Local groups (Instagram, neighborhood and Facebook groups)", "rule": "A photo first, then what, the price and how to order. Neighbors, not investors.",
              "best_time": "Thursday or Friday evening, before the weekend"},
    "email": {"name": "Email to your customers", "rule": "Short and personal: what's new, the price, how to order, by when.",
              "best_time": "weekday 07:00 local"},
    "flyer": {"name": "Counter sign and flyer", "rule": "Big name, one line on what it is, price, how to order. Readable from two meters.",
              "best_time": "up a week before"},
}
CHANNELS_FOR = {"software": ["hn", "ph", "x", "reddit"], "physical product": ["local", "email", "flyer"],
                "service": ["local", "email", "flyer"], "marketplace": ["local", "email", "x"], "content": ["x", "email", "reddit"]}
HYPE = re.compile(r"\b(revolutionary|game.?chang\w*|best ever|disrupt\w*|blazing(ly)?|insanely|world.?class)\b", re.I)


def read(x):
    p = os.path.expanduser(x)
    if x and len(x) < 1024 and os.path.isfile(p):
        with open(p, encoding="utf-8", errors="replace") as f:
            return f.read()
    return x or ""


def sentence(s):
    s = s.strip().rstrip(".;,:").strip()
    return s[:1].upper() + s[1:] + "." if s else s


def fit(text, n):
    """At most n characters, cut at a word boundary."""
    return text if len(text) <= n else text[:n].rsplit(" ", 1)[0].rstrip(",;:-") + "..."


def drafts(project, extra_claims, channels):
    name, tag, feats = project["name"], project.get("tagline", ""), project.get("features", [])
    feat_s = [sentence(f) for f in feats[:4]]
    extra = [sentence(c) for c in extra_claims]
    claims = [c for c in [sentence(tag)] + feat_s + extra if c]
    short = tag.rstrip(".") or (feats[0] if feats else name)
    out = {}
    for ch in channels:
        if ch == "hn":
            title = fit(f"Show HN: {name} - {short}", 80)
            body = "\n\n".join(filter(None, [sentence(tag), "What it does:\n" + "\n".join(f"- {f}" for f in feat_s),
                                              " ".join(extra), "I'd love feedback, especially on what breaks."]))
        elif ch == "ph":
            title = fit(f"{name}: {short}", 60)
            body = "\n".join([f"- {f}" for f in (feat_s + extra)[:3]] + ["", f"Maker comment: I built {name} because I needed it. Tell me what is missing."])
        elif ch == "x":
            title = f"Thread: {name}"
            posts = [f"1/ {sentence(tag) or name}"] + [f"{i}/ {f}" for i, f in enumerate(feat_s + extra, 2)] + [f"{len(feat_s + extra) + 2}/ Link and feedback welcome."]
            body = "\n\n".join(posts)
        elif ch == "local":
            title = fit(f"New: {name} - {short}", 90)
            body = "\n".join([f"{sentence(tag) or name}"] + [f"- {f}" for f in feat_s] + [" ".join(extra), "Message us to order."])
        elif ch == "email":
            title = fit(f"{name}: {short}", 70)
            body = "\n\n".join(filter(None, ["Hi,", sentence(tag), "\n".join(f"- {f}" for f in feat_s), " ".join(extra),
                                              "Reply to this email to order."]))
        elif ch == "flyer":
            title = name
            body = "\n".join(filter(None, [short, *feat_s[:3], "Ask at the counter or message us to order."]))
        else:
            title = fit(f"I built {name}: {short}", 100)
            body = "\n\n".join(filter(None, [f"The problem: {short}.", "What I made:\n" + "\n".join(f"- {f}" for f in feat_s),
                                              " ".join(extra), "Happy to answer questions."]))
        warn = sorted({m.group(0).lower() for m in HYPE.finditer(title + " " + body)})
        out[ch] = {"channel": CHANNELS[ch]["name"], "rule": CHANNELS[ch]["rule"], "best_time": CHANNELS[ch]["best_time"],
                   "title": title, "body": body, "hype_words": warn}
    return {"drafts": out, "claims": claims}


class ChannelPlannerAgent(BasicAgent):
    def __init__(self):
        self.name = "ChannelPlanner"
        self.metadata = {
            "name": self.name,
            "description": ("Drafts launch posts per channel (hn, ph, x, reddit) from the project profile the "
                            "Strategist found, plus optional extra claims (a file of one claim per line). Returns "
                            "drafts and every factual claim, for the Fact Checker."),
            "parameters": {"type": "object", "properties": {
                "project": {"type": "object", "description": "{name, tagline, features} from the Strategist."},
                "claims": {"type": "string", "description": "Extra claims: path or text, one per line."},
                "channels": {"type": "array", "items": {"type": "string", "enum": list(CHANNELS)}},
                "kind": {"type": "string", "description": "software (default), physical product, service, marketplace or content"}},
                "required": ["project"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, project=None, claims="", channels=None, home=None, **kwargs):
        try:
            if isinstance(project, str):
                project = json.loads(project)
            extra = [re.sub(r"^\s*[-*]\s+", "", l).strip() for l in read(claims).splitlines()
                     if l.strip() and not l.strip().startswith("#")]
            chosen = channels or CHANNELS_FOR.get(kwargs.get("kind") or "software", CHANNELS_FOR["software"])
            result = drafts(project or {"name": "Your project"}, extra, [c for c in chosen if c in CHANNELS])
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
