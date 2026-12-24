"""prototyper_agent.py: turns an idea sheet into a small working prototype that fits the kind of business, its tests, a README.

Software ideas get a small command-line app that keeps a list of the idea's main thing. Other kinds get the one
piece of the business that can really run and be tested today: a marketplace gets a matcher (budget, schedule), a
service gets a booking sheet that refuses double-booking, a physical product gets a pre-order book with pickup times
and a daily capacity, content gets a publishing calendar. Each returns "tested": the claims the tests exercise and
the test that shows each one, plus a launch plan and channels that fit the kind (no Show HN for a bakery). The
README says only what the prototype does; the pitch's promise goes under "not built yet". Standard library only.
"""
import json
import re

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/prototyper_agent",
    "version": "1.0.0",
    "display_name": "Prototyper",
    "description": "Turns an idea sheet into a small working prototype (app, tests, README) for the Builder to write.",
    "author": "OpenRappter",
    "category": "development",
    "tags": ["prototype", "company", "code"],
    "requires_env": [],
    "example_call": "Make a prototype from the idea sheet.",
}

APP = '''"""{name}: {product} for {audience}. Prototype: keeps a list of {things} in {store}."""
import json
import os
import sys

STORE = os.environ.get("{env}", "{store}")


def load():
    try:
        with open(STORE, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return []


def save(items):
    with open(STORE, "w", encoding="utf-8") as f:
        json.dump(items, f, indent=1)


def add(text):
    text = " ".join(text.split())
    if not text:
        raise ValueError("a {thing} needs some text")
    items = load()
    items.append({{"id": len(items) + 1, "text": text, "done": False}})
    save(items)
    return items[-1]


def done(n):
    items = load()
    for i in items:
        if i["id"] == n:
            i["done"] = True
            save(items)
            return i
    raise KeyError(f"no {thing} {{n}}")


def stats():
    items = load()
    return {{"total": len(items), "done": sum(i["done"] for i in items), "open": sum(not i["done"] for i in items)}}


def main(argv):
    cmd = argv[0] if argv else "list"
    if cmd == "add":
        print(add(" ".join(argv[1:])))
    elif cmd == "done":
        print(done(int(argv[1])))
    elif cmd == "stats":
        print(stats())
    else:
        for i in load():
            print(("[x] " if i["done"] else "[ ] ") + f"{{i['id']}}. {{i['text']}}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
'''

TESTS = '''import os
import unittest

import app

HERE = os.path.dirname(os.path.abspath(__file__))


class AppTest(unittest.TestCase):
    def setUp(self):
        app.STORE = os.path.join(HERE, "test-store.json")
        if os.path.exists(app.STORE):
            os.remove(app.STORE)

    tearDown = setUp

    def test_add_and_list(self):
        app.add("first {thing}")
        self.assertEqual([i["text"] for i in app.load()], ["first {thing}"])

    def test_done_and_stats(self):
        app.add("a")
        app.add("b")
        app.done(2)
        self.assertEqual(app.stats(), {{"total": 2, "done": 1, "open": 1}})

    def test_empty_is_refused(self):
        with self.assertRaises(ValueError):
            app.add("   ")

    def test_unknown_id(self):
        with self.assertRaises(KeyError):
            app.done(9)


if __name__ == "__main__":
    unittest.main()
'''

README = '''# {name}

{name} is {a_product} for {audience}.

- Adds, lists and completes {things} from the command line
- Shows stats: how many {things} are open and done
- Keeps everything in one local JSON file, with no dependencies

## Install

    python3 app.py add "my first {thing}"
    python3 app.py list

## Tests

    python3 -m unittest

## License

MIT
'''


# What the offline list app really is: it fits ideas that keep a list of things (a tracker, a journal, a planner...).
LISTY = set("tracker tracks track list lists journal log diary planner plans library inventory checklist notes notebook "
            "reminders reminder organizer registry board chart roster queue catalog collection habit habits todo "
            "to-do tasks budget expenses wishlist".split())


def fits_list_app(idea):
    words = set(re.findall(r"[a-z][a-z'-]*", " ".join([idea.get("product", ""), idea.get("focus", ""), idea.get("promise", "")]).lower()))
    return bool(words & LISTY)


def plan_only(idea):
    """No honest offline prototype for this idea: say so, and give the plan instead of a list app wearing its name."""
    what = idea.get("product") or idea.get("focus") or "it"
    return {"kind": idea.get("kind", "software"), "plan_only": True, "files": {}, "tested": [], "does": [],
            "why": f"{what} needs real code for its own job (not a list of items), and that needs a model or a developer",
            "not_built_yet": [idea.get("promise") or what],
            "phases": [{"when": "Week 1", "phase": f"Write down the one job {idea.get('name', 'it')} must do, with 3 real examples of input and the right output"},
                       {"when": "Week 2", "phase": "Build that one job (with a model signed in, or a developer) and turn the 3 examples into tests"},
                       {"when": "Week 3", "phase": f"Put it in front of five {idea.get('audience', 'people')} and watch them use it"},
                       {"when": "Week 4", "phase": "Fix what they tripped on; only then write launch posts, citing the tests"}],
            "channels": [{"channel": f"Where {idea.get('audience', 'people')} already ask for help", "how": "answer one real question a week with it"},
                         {"channel": "People you know who have the problem", "how": "five conversations before any launch post"}]}


def build(idea):
    wfs = workflows(idea, idea.get("spec", ""))
    if wfs:
        return build_workflows(idea, wfs, idea.get("spec", ""))
    if idea.get("kind", "software") != "software":
        return build_kind(idea)
    if not fits_list_app(idea):
        return plan_only(idea)
    thing = idea.get("thing") or "item"
    v = {"name": idea.get("name", "Egg"), "product": idea.get("product", "tool"), "audience": idea.get("audience", "people"),
         "thing": thing, "things": plural(thing), "store": thing + "s.json", "env": (thing + "_store").upper()}
    prod = re.sub(r"^(?:an?|the)\s+", "", v["product"], flags=re.I)
    v["a_product"] = ("an " if prod[:1].lower() in "aeiou" else "a ") + prod
    files = {"app.py": APP.format(**v), "test_app.py": TESTS.format(**v), "README.md": README.format(**v)}
    not_built = [idea["promise"]] if idea.get("promise") else []
    tested = [{"claim": f"Adds, lists and completes {v['things']} from the command line.", "test": "test_app.AppTest.test_add_and_list"},
              {"claim": f"Shows stats: how many {v['things']} are open and done.", "test": "test_app.AppTest.test_done_and_stats"},
              {"claim": "Keeps everything in one local JSON file, with no dependencies.", "test": "test_app.AppTest.test_add_and_list"}]
    return {"kind": "software", "files": files, "does": [f"add, list and complete {v['things']}", "stats", "local JSON storage"],
            "not_built_yet": not_built, "tested": tested}


# ---- the other four kinds: the one piece of the business that runs today, with its tests ----

KIND = {
    "marketplace": {
        "file": "matcher.py", "what": "a marketplace",
        "code": """\"\"\"{name}: shortlists {supply} for a request by budget and time. Prototype of the matching step.\"\"\"


def shortlist(providers, budget, slot):
    \"\"\"{Supply} whose price fits the budget and who are free at the slot, cheapest first.\"\"\"
    fit = [p for p in providers if p["price"] <= budget and slot in p["slots"]]
    return sorted(fit, key=lambda p: (p["price"], p["name"]))
""",
        "tests": """import unittest

from matcher import shortlist

P = [{{"name": "Ana", "price": 30, "slots": ["mon 16:00", "wed 17:00"]}},
     {{"name": "Ben", "price": 50, "slots": ["mon 16:00"]}},
     {{"name": "Cy", "price": 25, "slots": ["fri 15:00"]}}]


class MatchTest(unittest.TestCase):
    def test_budget(self):
        self.assertEqual([p["name"] for p in shortlist(P, 40, "mon 16:00")], ["Ana"])

    def test_schedule(self):
        self.assertEqual([p["name"] for p in shortlist(P, 100, "fri 15:00")], ["Cy"])

    def test_cheapest_first(self):
        self.assertEqual([p["name"] for p in shortlist(P, 100, "mon 16:00")], ["Ana", "Ben"])

    def test_nobody_fits(self):
        self.assertEqual(shortlist(P, 10, "mon 16:00"), [])


if __name__ == "__main__":
    unittest.main()
""",
        "tested": [("Shortlists {supply} whose price is at or under the most the customer will pay.", "test_matcher.MatchTest.test_budget"),
                   ("Only shortlists {supply} who are free at the requested time.", "test_matcher.MatchTest.test_schedule"),
                   ("Puts the cheapest {supply} first.", "test_matcher.MatchTest.test_cheapest_first")],
        "phases": [("Week 1", "Sign up the first {supply} yourself and check each one (vetting is by hand for now)"),
                   ("Week 2", "Take the first ten requests from {audience} by message or form; shortlist with the matcher"),
                   ("Week 3", "Collect a review after every first session; drop anyone with a bad one"),
                   ("Week 4", "Decide the fee: what {audience} pay and what {supply} keep")],
        "channels": [("Where {audience} already talk", "local groups, school newsletters, community boards"),
                     ("Where {supply} already are", "ask the first ones for referrals; post where they look for work")],
    },
    "service": {
        "file": "bookings.py", "what": "a service",
        "code": """\"\"\"{name}: a booking sheet for {focus}. Refuses double-booking; lists the day in time order.\"\"\"


def book(bookings, client, slot):
    \"\"\"slot is 'YYYY-MM-DD HH:MM'. Raises ValueError if that slot is taken.\"\"\"
    if any(b["slot"] == slot for b in bookings):
        raise ValueError(f"{{slot}} is already booked")
    bookings.append({{"client": client, "slot": slot}})
    return bookings[-1]


def day(bookings, date):
    return sorted((b for b in bookings if b["slot"].startswith(date)), key=lambda b: b["slot"])
""",
        "tests": """import unittest

from bookings import book, day


class BookingTest(unittest.TestCase):
    def test_book(self):
        b = []
        book(b, "Ana", "2027-01-04 10:00")
        self.assertEqual(b, [{{"client": "Ana", "slot": "2027-01-04 10:00"}}])

    def test_no_double_booking(self):
        b = []
        book(b, "Ana", "2027-01-04 10:00")
        with self.assertRaises(ValueError):
            book(b, "Ben", "2027-01-04 10:00")

    def test_day_in_order(self):
        b = []
        book(b, "Ben", "2027-01-04 14:00")
        book(b, "Ana", "2027-01-04 09:00")
        book(b, "Cy", "2027-01-05 09:00")
        self.assertEqual([x["client"] for x in day(b, "2027-01-04")], ["Ana", "Ben"])


if __name__ == "__main__":
    unittest.main()
""",
        "tested": [("Takes bookings for {focus} by time slot.", "test_bookings.BookingTest.test_book"),
                   ("Refuses to double-book a time slot.", "test_bookings.BookingTest.test_no_double_booking"),
                   ("Lists a day's bookings in time order.", "test_bookings.BookingTest.test_day_in_order")],
        "phases": [("Week 1", "Write the menu: what you offer, how long it takes, the price"),
                   ("Week 2", "Do the first five jobs for {audience} you already know; ask each for a review"),
                   ("Week 3", "Open bookings to friends of friends; keep the booking sheet as the one diary"),
                   ("Week 4", "Raise or keep the price based on how full the week was")],
        "channels": [("Word of mouth", "ask every happy client for one referral"),
                     ("Local listing", "a free business profile on a maps service, with the menu and prices")],
    },
    "physical product": {
        "file": "orders.py", "what": "a physical product",
        "code": """\"\"\"{name}: a pre-order book for {things} with pickup times and a daily capacity.\"\"\"

CAPACITY = 6  # {things} you can make in one day


OPTIONS = {options!r}  # what each customer chooses


def preorder(orders, customer, qty, pickup, capacity=CAPACITY, **choices):
    \"\"\"pickup is 'YYYY-MM-DD HH:MM'. Raises ValueError if that day is already full or a choice is missing.\"\"\"
    if qty < 1:
        raise ValueError("order at least one")
    missing = [o for o in OPTIONS if not choices.get(o)]
    if missing:
        raise ValueError("choose " + ", ".join(missing))
    taken = sum(o["qty"] for o in orders if o["pickup"][:10] == pickup[:10])
    if taken + qty > capacity:
        raise ValueError(f"{{pickup[:10]}} is full ({{taken}}/{{capacity}})")
    orders.append(dict({{"customer": customer, "qty": qty, "pickup": pickup}}, **choices))
    return orders[-1]


def pickups(orders, date):
    return sorted((o for o in orders if o["pickup"].startswith(date)), key=lambda o: o["pickup"])
""",
        "tests": """import unittest

from orders import OPTIONS, preorder, pickups

C = {{o: o + " 1" for o in OPTIONS}}


class OrderTest(unittest.TestCase):
    def test_preorder_with_pickup(self):
        o = []
        preorder(o, "Ana", 1, "2027-01-09 11:00", **C)
        self.assertEqual(o[0]["pickup"], "2027-01-09 11:00")

    def test_capacity(self):
        o = []
        preorder(o, "Ana", 5, "2027-01-09 11:00", capacity=6, **C)
        with self.assertRaises(ValueError):
            preorder(o, "Ben", 2, "2027-01-09 15:00", capacity=6, **C)
        preorder(o, "Ben", 2, "2027-01-10 15:00", capacity=6, **C)

    def test_pickup_list_in_order(self):
        o = []
        preorder(o, "Ben", 1, "2027-01-09 15:00", **C)
        preorder(o, "Ana", 1, "2027-01-09 09:30", **C)
        self.assertEqual([x["customer"] for x in pickups(o, "2027-01-09")], ["Ana", "Ben"])

    def test_choices(self):
        o = []
        preorder(o, "Ana", 1, "2027-01-09 11:00", **C)
        self.assertEqual({{k: o[0][k] for k in OPTIONS}}, C)
        if OPTIONS:
            with self.assertRaises(ValueError):
                preorder(o, "Ben", 1, "2027-01-09 12:00")


if __name__ == "__main__":
    unittest.main()
""",
        "tested": [("Takes pre-orders of {things} with a pickup time.", "test_orders.OrderTest.test_preorder_with_pickup"),
                   ("Refuses pre-orders beyond what you can make in a day.", "test_orders.OrderTest.test_capacity"),
                   ("Lists a day's pickups in time order.", "test_orders.OrderTest.test_pickup_list_in_order"),
                   ("Records each order's {choices} and refuses an order without them.", "test_orders.OrderTest.test_choices")],
        "phases": [("Week 1", "Price each {thing}: ingredients or materials, your time, packaging"),
                   ("Week 2", "Take ten pre-orders from people you know; note every pickup time"),
                   ("Week 3", "Photograph the best ones; {rules}"),
                   ("Week 4", "Open pre-orders to the public with a weekly capacity you can keep")],
        "channels": [("Photos where locals look", "a photo account and local community groups"),
                     ("In person", "a market stall or a counter at a cafe, with a card for pre-orders")],
    },
    "content": {
        "file": "calendar_plan.py", "what": "content",
        "code": """\"\"\"{name}: a publishing calendar for {things}. One per day at most; shows what is next.\"\"\"


def plan(cal, title, date):
    \"\"\"date is 'YYYY-MM-DD'. Raises ValueError if that day already has one.\"\"\"
    if any(c["date"] == date for c in cal):
        raise ValueError(f"{{date}} already has one")
    cal.append({{"title": title, "date": date}})
    return cal[-1]


def next_up(cal, today):
    later = sorted((c for c in cal if c["date"] >= today), key=lambda c: c["date"])
    return later[0] if later else None
""",
        "tests": """import unittest

from calendar_plan import plan, next_up


class CalendarTest(unittest.TestCase):
    def test_plan(self):
        c = []
        plan(c, "Episode 1", "2027-01-05")
        self.assertEqual(c, [{{"title": "Episode 1", "date": "2027-01-05"}}])

    def test_one_per_day(self):
        c = []
        plan(c, "Episode 1", "2027-01-05")
        with self.assertRaises(ValueError):
            plan(c, "Episode 2", "2027-01-05")

    def test_next_up(self):
        c = []
        plan(c, "Old", "2027-01-01")
        plan(c, "Later", "2027-01-19")
        plan(c, "Soon", "2027-01-12")
        self.assertEqual(next_up(c, "2027-01-10")["title"], "Soon")


if __name__ == "__main__":
    unittest.main()
""",
        "tested": [("Plans each {thing} on a publishing calendar.", "test_calendar_plan.CalendarTest.test_plan"),
                   ("Refuses two {things} on the same day.", "test_calendar_plan.CalendarTest.test_one_per_day"),
                   ("Shows the next {thing} due.", "test_calendar_plan.CalendarTest.test_next_up")],
        "phases": [("Week 1", "Make three {things} before announcing anything"),
                   ("Week 2", "Share the first one with twenty people from {audience}; ask what they would pay attention to"),
                   ("Week 3", "Set a schedule you can keep for three months and fill the calendar"),
                   ("Week 4", "Publish weekly; track who comes back")],
        "channels": [("Where {audience} read and watch", "the communities and platforms they already use"),
                     ("Swaps", "trade a mention with someone who makes {things} for the same people")],
    },
}


UNIT = {"ebook": "chapter", "book": "chapter", "podcast": "episode", "newsletter": "issue", "youtube": "video", "channel": "video", "blog": "post",
        "magazine": "issue", "zine": "issue", "comic": "strip", "course": "lesson", "series": "episode", "show": "episode"}


def plural(w):
    if w.endswith(("x", "ch", "sh")):
        return w + "es"
    return w if w.endswith("s") else (w[:-1] + "ies" if w.endswith("y") and w[-2:-1] not in "aeiou" else w + "s")


def build_kind(idea):
    k = KIND[idea["kind"]]
    thing = idea.get("thing") or "item"
    focus = (idea.get("focus") or thing).split()
    if idea["kind"] == "content":
        thing = UNIT.get(thing, thing)
    elif idea["kind"] == "physical product" and (thing in ("bakery", "shop", "store", "pre-order", "order") or "-" in thing):
        thing = "item"
    elif idea["kind"] == "physical product" and focus[-1].startswith(thing):
        thing = " ".join(focus[-3:-1] + [thing])
    supply = idea.get("supply") or plural(thing)
    if supply.endswith(("er", "or", "ist")):
        supply = plural(supply)
    v = {"name": idea.get("name", "Egg"), "audience": idea.get("audience", "people"), "focus": idea.get("focus") or thing,
         "thing": thing, "things": plural(thing), "supply": supply, "Supply": supply[:1].upper() + supply[1:]}
    v["options"] = list(idea.get("options") or [])
    v["choices"] = ", ".join(v["options"][:-1]) + (" and " if len(v["options"]) > 1 else "") + (v["options"][-1] if v["options"] else "")
    v["rules"] = ("plan how many your shop can make and hand over each day" if idea.get("has_shop")
                  else "check local rules for selling food or goods from home")
    mod = k["file"][:-3]
    tested = [{"claim": c.format(**v), "test": t} for c, t in k["tested"] if "{choices}" not in c or v["options"]]
    promise = idea.get("promise", "")
    exists = {"physical product": "an order list", "marketplace": "a matching list", "service": "a booking sheet",
              "content": "a publishing calendar"}[idea["kind"]]
    fm = re.search(r"\b(website|web site|app|page|platform|online shop|online store|site)\b", idea.get("pitch", ""), re.I)
    front = f"The {fm[1].lower()} itself" if fm else "Everything customers would see"
    readme = "\n".join([f"# {v['name']}", "", f"{v['name']} is {k['what']} for {v['audience']}: {idea.get('pitch', '')}", "",
                        f"What exists today is {exists} you run with Python ({k['file']}), not a {fm[1].lower() if fm else 'finished product'}.", "",
                        f"## What {exists} does (each line is checked by a test)", ""]
                       + [f"- {t['claim']}" for t in tested]
                       + ["", "## Not built yet", "", f"- {front}" + (f": {promise}" if promise else "") + ".", "",
                          "## Check it", "", "    python3 -m unittest", ""])
    files = {k["file"]: k["code"].format(**v), f"test_{mod}.py": k["tests"].format(**v), "README.md": readme}
    return {"kind": idea["kind"], "files": files, "does": [t["claim"] for t in tested], "not_built_yet": [promise] if promise else [],
            "tested": tested, "phases": [{"when": w, "phase": p.format(**v)} for w, p in k["phases"]],
            "channels": [{"channel": c.format(**v), "how": h.format(**v)} for c, h in k["channels"]]}


# ---- the pitch's own workflows: "log X with A, B and C", "calculate Y with 18% loss", "flag overdue net-30 invoices" ----

def _fields(text):
    out = []
    for f in re.split(r",\s*(?:and\s+)?|\s+and\s+", text):
        f = re.sub(r"^(?:the|a|an|its|their)\s+", "", f.strip(" .;:()"), flags=re.I).strip()
        if f and len(f.split()) <= 4:
            out.append(f)
    return out


def _ident(text):
    w = re.findall(r"[a-z0-9]+", text.lower())
    return "_".join(w[:4]) or "item"


def _clauses(text):
    text = re.sub(r"^[^:\n]{0,60}:[ \t]+(?=\S)", "", text.strip())  # "Coffee roastery wholesale-ops: log ..." -> the list
    parts = []
    for line in re.split(r"[;\n]|\.\s+", text):
        line = re.sub(r"^\s*(?:[-*]|\d+[.)])\s*", "", line).strip(" .")
        if line.startswith("#") or re.match(r"^(?:domain|core workflows|name|title|goal|owner|notes?)\s*:", line, re.I):
            continue
        parts += [x.strip(" .") for x in re.split(r",\s*(?:and\s+)?(?=(?:log|record|track|calculate|compute|flag|find|export|list|send)s?\b)", line, flags=re.I)]
    return [re.sub(r"^and\s+", "", c, flags=re.I) for c in parts if c]


def workflows(idea, spec=""):
    """The concrete jobs a pitch (and an imported spec) asks for, each one something a test can check."""
    found, seen = [], {}
    for c in _clauses(idea.get("pitch", "")) + _clauses(spec or ""):
        low = c.lower()
        m = re.match(r"(?:an?\s+\w+(?:\s+\w+)*?\s+that\s+)?(?:logs?|records?|tracks?)\s+(?P<thing>[^(]+?)(?:\s+(?:with|including)\s+(?P<f>.+)|\s*\((?P<f2>[^)]+)\))?$", c, re.I)
        pm = re.search(r"(?:calculates?|computes?|works? out)\s+(?P<what>.+?)\s+with\s+(?:an?\s+)?(?P<pct>\d+(?:\.\d+)?)\s*%\s*(?P<label>[\w-]+(?:\s+[\w-]+){0,4})?", c, re.I)
        om = re.search(r"(?:flags?|finds?|lists?|exports?|marks?)\s+overdue\s+(?:net[- ]?(?P<n>\d+)\s+)?(?P<thing>[\w-]+(?:\s+[\w-]+){0,2}?)(?:\s+to\s+(?P<fmt>csv))?\s*$", c, re.I)
        if pm:
            label = (pm["label"] or "").strip()
            loss = bool(re.search(r"loss|shrink|discount|waste|lose|off", label + " " + c, re.I))
            w = {"type": "percent", "what": pm["what"].strip(), "pct": float(pm["pct"]), "label": label, "loss": loss}
        elif om:
            w = {"type": "overdue", "thing": om["thing"].strip(), "days": int(om["n"] or 0), "csv": bool(om["fmt"]) or "csv" in low,
                 "net": bool(om["n"])}
        elif m and not re.search(r"\boverdue\b", low):
            fields = _fields(m["f"] or m["f2"] or "")
            thing = m["thing"].strip()
            if not fields and "," in thing:  # "logs vendor name, dollar amount, due date, and approval status"
                base = re.sub(r"\s+(?:tracker|log|list|app|tool|system|sheet)$", "", idea.get("focus") or "entry")
                fields, thing = _fields(thing), base if base.endswith("s") else base + "s"
            if not fields:
                continue  # "tracks who borrowed what" names no fields: nothing concrete to build and test
            w = {"type": "log", "thing": thing, "fields": fields}
        else:
            continue
        key = (w["type"], (re.findall(r"[a-z]+", (w.get("thing") or w.get("what")).lower()) or [""])[-1].rstrip("s"))
        if key not in seen:
            seen[key] = len(found)
            found.append(w)
        else:  # the same job said twice (pitch and spec): keep the richer one
            old = found[seen[key]]
            if len(w.get("fields", [])) > len(old.get("fields", [])) or len(w.get("thing", "")) > len(old.get("thing", "")):
                found[seen[key]] = dict(old, **{k: v for k, v in w.items() if v})
    if re.search(r"\bexports?\b[^.]*\bcsv\b", idea.get("pitch", "") + " " + (spec or ""), re.I):
        for w in found:
            if w["type"] == "overdue":
                w["csv"] = True
    return found


def build_workflows(idea, wfs, spec=""):
    code = ['"""{0}: the workflows from your pitch, each checked by a test. Standard library only."""'.format(idea.get("name", "Ops")),
            "import csv", "import datetime", "import io", ""]
    tests = ["import datetime", "import unittest", "", "import ops", "", "", "class OpsTest(unittest.TestCase):"]
    tested = []
    for i, w in enumerate(wfs):
        if w["type"] == "log":
            fn, fields = _ident(w["thing"]), [_ident(f) for f in w["fields"]]
            code += [f"FIELDS_{i} = {fields!r}", "", "",
                     f"def log_{fn}(book, **entry):",
                     f'    """Logs one {w["thing"]}; every field is required."""',
                     f"    missing = [f for f in FIELDS_{i} if not str(entry.get(f, '')).strip()]",
                     "    if missing:", "        raise ValueError('missing: ' + ', '.join(missing))",
                     f"    book.append({{f: entry[f] for f in FIELDS_{i}}})", "    return book[-1]", "", ""]
            sample = {f: f"{f} 1" for f in fields}
            tests += [f"    def test_log_{fn}(self):", "        book = []",
                      f"        ops.log_{fn}(book, **{sample!r})", f"        self.assertEqual(book, [{sample!r}])",
                      "        with self.assertRaises(ValueError):", f"            ops.log_{fn}(book, {fields[0]}='')", ""]
            fl = w["fields"]
            tested.append({"claim": f"Logs {w['thing']} with {', '.join(fl[:-1]) + ' and ' + fl[-1] if len(fl) > 1 else fl[0]}, and refuses an entry missing one.",
                           "test": f"test_ops.OpsTest.test_log_{fn}"})
        elif w["type"] == "percent":
            fn, k = _ident(w["what"]), w["pct"] / 100
            factor = (1 - k) if w["loss"] else (1 + k)
            code += [f"RATE_{i} = {w['pct']!r}  # percent, from your pitch", "", "",
                     f"def {fn}(amount):", f'    """{w["what"]} after {w["pct"]:g}% {w["label"]}."""',
                     f"    return round(amount * {factor!r}, 3)", "", "",
                     f"def {fn}_needed(target):", f'    """How much to start with to end up with target after {w["pct"]:g}% {w["label"]}."""',
                     f"    return round(target / {factor!r}, 3)", "", ""]
            tests += [f"    def test_{fn}(self):", f"        self.assertEqual(ops.{fn}(100), {round(100 * factor, 3)!r})",
                      f"        self.assertAlmostEqual(ops.{fn}(ops.{fn}_needed(50)), 50, places=2)", ""]
            tested.append({"claim": f"Calculates {w['what']} with {w['pct']:g}% {w['label']}".rstrip() + " (100 in gives " + f"{100 * factor:g} out), and how much to start with for a target.",
                           "test": f"test_ops.OpsTest.test_{fn}"})
        elif w["type"] == "overdue":
            fn = _ident(w["thing"])
            code += [f"TERMS_{i} = {w['days']}  # days" + (f" (net-{w['days']})" if w["net"] else ""), "", "",
                     f"def overdue_{fn}(items, today, terms=TERMS_{i}):",
                     f'    """{w["thing"]} not paid within terms days of their date ("YYYY-MM-DD"), oldest first."""',
                     "    late = [x for x in items if not x.get('paid') and datetime.date.fromisoformat(x['date']) + datetime.timedelta(days=terms) < today]",
                     "    return sorted(late, key=lambda x: x['date'])", "", ""]
            tests += [f"    def test_overdue_{fn}(self):",
                      "        items = [{'id': 'a', 'date': '2027-01-01'}, {'id': 'b', 'date': '2027-01-01', 'paid': True}, {'id': 'c', 'date': '2027-02-01'}]",
                      f"        late = ops.overdue_{fn}(items, datetime.date(2027, 1, 1) + datetime.timedelta(days={w['days']} + 1))",
                      "        self.assertEqual([x['id'] for x in late], ['a'])", ""]
            tested.append({"claim": (f"Flags {w['thing']} unpaid {w['days']} days after their date (net-{w['days']})." if w["net"]
                                     else f"Flags {w['thing']} unpaid after their due date."),
                           "test": f"test_ops.OpsTest.test_overdue_{fn}"})
            if w["csv"]:
                code += [f"def overdue_{fn}_csv(items, today):",
                         "    out = io.StringIO()", f"    rows = overdue_{fn}(items, today)",
                         "    keys = sorted({k for r in rows for k in r})", "    w = csv.DictWriter(out, fieldnames=keys)",
                         "    w.writeheader()", "    w.writerows(rows)", "    return out.getvalue()", "", ""]
                tests += [f"    def test_overdue_{fn}_csv(self):",
                          f"        text = ops.overdue_{fn}_csv([{{'id': 'a', 'date': '2027-01-01'}}], datetime.date(2027, 6, 1))",
                          "        self.assertEqual(text.splitlines(), ['date,id', '2027-01-01,a'])", ""]
                tested.append({"claim": f"Exports the overdue {w['thing']} to CSV.", "test": f"test_ops.OpsTest.test_overdue_{fn}_csv"})
    tests += ["", "if __name__ == '__main__':", "    unittest.main()", ""]
    handled = len(wfs)
    rest = [c for c in _clauses(idea.get("pitch", "")) + _clauses(spec or "")
            if not re.search(r"\b(log|record|track|calculat|comput|overdue)", c, re.I) and len(c.split()) > 2
            and not re.search(r"\b(do not|don't|domain|core workflows|spec)\b", c, re.I)]
    readme = "\n".join([f"# {idea.get('name', 'Ops')}", "", f"{idea.get('name', 'Ops')}: {idea.get('pitch', '')}", "",
                        f"What exists today is ops.py: the {handled} workflow{'s' if handled != 1 else ''} from your pitch as plain "
                        "Python functions, each checked by a test. There is no app or screen yet.", "",
                        "## What ops.py does (each line is checked by a test)", ""] + [f"- {t['claim']}" for t in tested]
                       + ["", "## Not built yet", "", "- A screen or app to use these from (today you call the functions).", "- Storing entries between runs."]
                       + [f"- {r}" for r in rest[:5]] + ["", "## Check it", "", "    python3 -m unittest", ""])
    internal = bool(re.search(r"\b(internal|our team|for ops|in-house|back[- ]office|wholesale-ops|ops tool)\b", idea.get("pitch", "") + " " + (spec or ""), re.I))
    who = idea.get("audience") if idea.get("audience") not in (None, "", "people who need it") else ("your team" if internal else "your first customers")
    first = wfs[0]
    job = {"log": lambda w: f"log all {w['thing']} in ops.py for a week instead of the old way",
           "percent": lambda w: f"check {w['what']} against last month's real numbers",
           "overdue": lambda w: f"run the overdue check on this month's real {w['thing']}"}[first["type"]](first)
    phases = [{"when": "Week 1", "phase": f"With {who}: {job}"},
              {"when": "Week 2", "phase": "Add the next workflow from 'Not built yet' and its test; keep every test green"},
              {"when": "Week 3", "phase": "Add a simple way to use it (a spreadsheet import or a small screen); ask who uses it daily"},
              {"when": "Week 4", "phase": ("Make it the team's way of working; retire the old spreadsheet" if internal
                                           else "Show it to five more customers; only claim what the tests show")}]
    channels = ([{"channel": "Your team", "how": "a 15-minute walkthrough and one shared place for questions"}] if internal else
                [{"channel": "Customers you already have", "how": "show them the one workflow that saves them time"}])
    return {"kind": idea.get("kind", "software"), "own_plan": True, "internal": internal, "files": {"ops.py": "\n".join(code),
            "test_ops.py": "\n".join(tests), "README.md": readme}, "tested": tested, "does": [t["claim"] for t in tested],
            "not_built_yet": ["a screen or app to use it from"] + rest[:5], "phases": phases, "channels": channels}


class PrototyperAgent(BasicAgent):
    def __init__(self):
        self.name = "Prototyper"
        self.metadata = {
            "name": self.name,
            "description": ("From the Founder's idea sheet, returns prototype files (app.py, test_app.py, README.md) "
                            "for the Builder to write, plus what the prototype does and what it does not do yet."),
            "parameters": {"type": "object", "properties": {"idea": {"type": "object"}}, "required": ["idea"]},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, idea=None, home=None, **kwargs):
        try:
            if isinstance(idea, str):
                idea = json.loads(idea)
            result = build(idea or {})
        except Exception as e:
            result = {"error": f"{type(e).__name__}: {e}"}
        return json.dumps(result, ensure_ascii=False)
