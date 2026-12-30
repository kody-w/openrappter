"""Chance: lots, teams, an order, dice, a coin, a number. Drawn by the computer's own source of chance, never thought up by the AI:
one that "picks at random" in its head has favorites, and lots that somebody chose are no lots.
"""
import json
import secrets

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/chance_agent",
    "version": "1.0.0",
    "display_name": "Chance",
    "description": "Draws lots, teams, an order, dice, a coin or a number by real chance.",
    "author": "OpenRappter",
    "tags": [],
    "category": "productivity",
}
DRAW = secrets.SystemRandom()


def names_of(v):
    """Names as a list, from a list or a line; the same one twice counts once."""
    v = v if isinstance(v, list) else str(v or "").replace(";", ",").replace("\n", ",").split(",")
    return list(dict.fromkeys(str(n).strip() for n in v if str(n).strip()))


def gives(names, apart):
    """Who gives to whom: everybody gives once and gets once, nobody to themselves or to one they are kept apart from. None: it can't be done."""
    may = {n: [m for m in names if m != n and frozenset((n.lower(), m.lower())) not in apart] for n in names}
    for _ in range(2000):   # drawn anew until all rules hold: so every lawful outcome is as likely as any other
        got = names[:]
        DRAW.shuffle(got)
        if all(m in may[n] for n, m in zip(names, got)):
            return dict(zip(names, got))
    to = {}   # so many rules that luck finds none: look for one, in a drawn order

    def find(n, seen):
        for m in DRAW.sample(may[n], len(may[n])):
            if m not in seen:
                seen.add(m)
                if m not in to or find(to[m], seen):
                    to[m] = n
                    return True
        return False
    return {n: m for m, n in to.items()} if all(find(n, set()) for n in DRAW.sample(names, len(names))) else None


class ChanceAgent(BasicAgent):
    def __init__(self):
        self.name = "Chance"
        self.metadata = {
            "name": self.name,
            "description": ("Real chance: draw lots, make teams, an order, throw dice or a coin, a number. Use it whenever something shall be random, drawn, shuffled or fair "
                            "(who gives whom a present, who begins, two teams, pick a winner, heads or tails). Never pick yourself and call it drawn."),
            "parameters": {"type": "object", "properties": {
                "what": {"type": "string", "enum": ["pairs", "pick", "teams", "order", "dice", "coin", "number"], "description": "pairs: who gives to whom, each gives and gets once. pick: some of the names."},
                "names": {"type": "array", "items": {"type": "string"}, "description": "For pairs, pick, teams and order: all of them (people, films, places)."},
                "not_together": {"type": "array", "items": {"type": "array", "items": {"type": "string"}}, "description": "For pairs and teams: those who shall not meet, like [[\"Ann\", \"Ben\"]]."},
                "how_many": {"type": "integer", "description": "pick: how many are drawn (1). teams: how many teams (2). dice and coin: how many are thrown (1). number: how many different ones (1)."},
                "sides": {"type": "integer", "description": "For dice: 6 when left out."},
                "lowest": {"type": "integer", "description": "For number: 1 when left out."},
                "highest": {"type": "integer", "description": "For number."}}, "required": ["what"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        sorry = lambda m: json.dumps({"status": "error", "message": m}, ensure_ascii=False)
        what, names = str(kwargs.get("what") or "").lower().strip(), names_of(kwargs.get("names"))

        def whole(key, other):
            try:
                return int(kwargs.get(key) if kwargs.get(key) not in (None, "") else other)
            except (TypeError, ValueError):
                return other
        many = whole("how_many", 2 if what == "teams" else 1)
        rules = [names_of(g) for g in kwargs.get("not_together") or [] if isinstance(g, (list, str))]
        apart = {frozenset((a.lower(), b.lower())) for g in rules for a in g for b in g if a.lower() != b.lower()}
        known = {n.lower() for n in names}
        strange = sorted({n for g in rules for n in g if n.lower() not in known})
        if what in ("pairs", "pick", "teams", "order"):
            if len(names) < 2 or len(names) > 2000:
                return sorry("Hand me all the names, at least two.")
            if strange and what in ("pairs", "teams"):
                return sorry("Not among the names: %s. Write each name the same way in both." % ", ".join(strange))
        if what == "pairs":
            out = gives(names, apart)
            if out is None:
                return sorry("With these rules nobody can give to everybody once. Ask which rule may go.")
            out = {"gives to": out, "note": "Each gives once and gets once. When it shall stay a secret, do not tell it in your answer: put it on cards."}
        elif what == "pick":
            if not 1 <= many <= len(names):
                return sorry("There are only %d names." % len(names))
            out = {"drawn": DRAW.sample(names, many)}
        elif what == "order":
            out = {"order": DRAW.sample(names, len(names))}
        elif what == "teams":
            if not 2 <= many <= len(names):
                return sorry("That many teams can't be made of %d." % len(names))
            for _ in range(5000):
                all_ = DRAW.sample(names, len(names))
                teams = [all_[i::many] for i in range(many)]
                if not any(frozenset((a.lower(), b.lower())) in apart for t in teams for i, a in enumerate(t) for b in t[i + 1:]):
                    break
            else:
                return sorry("I found no teams that keep all of these apart. Ask which rule may go, or make more teams.")
            out = {"teams": teams}
        elif what == "dice":
            sides = whole("sides", 6)
            if not (2 <= sides <= 1000 and 1 <= many <= 100):
                return sorry("From 1 to 100 dice, each with 2 to 1000 sides.")
            thrown = [DRAW.randint(1, sides) for _ in range(many)]
            out = dict({"thrown": thrown}, **({"together": sum(thrown)} if many > 1 else {}))
        elif what == "coin":
            if not 1 <= many <= 100:
                return sorry("From 1 to 100 throws.")
            out = {"thrown": [DRAW.choice(["heads", "tails"]) for _ in range(many)]}
        elif what == "number":
            low, high = whole("lowest", 1), whole("highest", 0)
            if kwargs.get("highest") in (None, "") or high < low:
                return sorry("Say up to which number.")
            if not 1 <= many <= min(1000, high - low + 1):
                return sorry("There are not that many different numbers between them.")
            out = {"drawn": DRAW.sample(range(low, high + 1), many)}
        else:
            return sorry("Say what: pairs, pick, teams, order, dice, coin or number.")
        return json.dumps(dict({"status": "success"}, **out), ensure_ascii=False)
