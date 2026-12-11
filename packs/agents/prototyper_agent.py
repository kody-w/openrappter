"""prototyper_agent.py: turns an idea sheet into a small working prototype: a command-line app, its tests, a README.

The app keeps a list of the idea's main thing (habits, books, orders...) in a local JSON file: add, list, done,
stats. It is a starting point that really runs, not the finished product; the README says only what it does, so
every README line is true. The Builder writes the files and the Checker runs the tests. Standard library only.
"""
import json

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

{name} is a {product} for {audience}.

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


def build(idea):
    thing = idea.get("thing") or "item"
    v = {"name": idea.get("name", "Egg"), "product": idea.get("product", "tool"), "audience": idea.get("audience", "people"),
         "thing": thing, "things": thing + "s", "store": thing + "s.json", "env": (thing + "_store").upper()}
    files = {"app.py": APP.format(**v), "test_app.py": TESTS.format(**v), "README.md": README.format(**v)}
    not_built = [idea["promise"]] if idea.get("promise") else []
    return {"files": files, "does": [f"add, list and complete {v['things']}", "stats", "local JSON storage"], "not_built_yet": not_built}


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
