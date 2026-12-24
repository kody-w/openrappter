"""Every pack's result feeds the locked UI card (UI-SPEC rule 2/3): one plain sentence, a title, a compact preview, an
artifact to open, a "How I know" receipt with its file, ONE next action, and an inbox flag.

  python3 tests/repro/card_test.py
"""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from exact_test import ExactRepro  # noqa: E402
from repro_test import long_notes, messy_csv, messy_todo  # noqa: E402

PACK_WORDS = ("pack ", "--", "daily-ops", "personal-twin", "Daily Ops Pack", "Research Pack", "Synapse", "rooms")


class Card(ExactRepro):
    def card(self, *args, later=False, example=False):
        out = self.pack(*args, "--json", *(["--later"] if later else []), ok=False)
        res = json.loads(out[out.index("{"):])
        self.assertIn("card", res, out[-500:])
        c = res["card"]
        self.assertIsInstance(c["sentence"], str)
        self.assertNotIn("\n", c["sentence"])
        self.assertTrue(c["sentence"].endswith((".", "!", "?")), c["sentence"])
        self.assertLessEqual(c["sentence"].count(". "), 1, f"more than one sentence: {c['sentence']}")
        for w in PACK_WORDS:
            self.assertNotIn(w, c["sentence"], f"pack jargon in the sentence: {c['sentence']}")
        self.assertTrue(c["title"])
        self.assertIsInstance(c["preview"], list)
        self.assertTrue(1 <= len(c["preview"]) <= 5, c["preview"])
        self.assertTrue(all(isinstance(x, str) and x and len(x) <= 200 for x in c["preview"]))
        if c["open"] is not None:
            self.assertTrue(os.path.isabs(c["open"]) and os.path.exists(c["open"]), c["open"])
        r = c["receipt"]
        self.assertTrue(r["summary"] and r["id"] and isinstance(r["details"], list))
        self.assertTrue(os.path.isabs(r["path"]) and os.path.isfile(r["path"]), r["path"])
        self.assertTrue(c["next"]["label"] and c["next"]["command"])
        self.assertNotIn("--", c["next"]["label"])
        self.assertIs(c["inbox"], later)
        if not example:
            self.guard(json.dumps(c))
        return c

    def test_daily_ops_large(self):
        text, *_ = messy_todo()
        self.write("todo.md", text, newline="")
        c = self.card("try", "daily-ops", "todo.md", "--date", "2026-12-17")
        self.assertRegex(c["sentence"], r"^Here's your day: \d+ things for Thursday 17 December")
        self.assertTrue(c["open"].endswith("plan-2026-12-17.md"))
        self.assertLessEqual(len(c["preview"]), 5)
        for line in c["preview"]:
            self.assertRegex(line, r"^Thursday: [^()]+?( · (due|overdue since) (Mon|Tue|Wed|Thu|Fri|Sat|Sun|\d{1,2} [A-Z][a-z]{2}))?$")
        self.assertIn("· overdue since", c["preview"][0], "most urgent (overdue) first")

    def test_research_claims_and_ask(self):
        for rel, t in long_notes().items():
            self.write(rel, t)
        self.write("claims.md", "The Acme kickoff is on 14 January in the Lisbon office.\nAcme doubled its revenue last year.\n")
        c = self.card("try", "research", "notes", "--claims", "claims.md")
        self.assertIn("1 hold up", c["sentence"])
        self.assertTrue(c["preview"][0].startswith("UNSUPPORTED"))
        c = self.card("first-run", "research", "--ask", "When is the Acme kickoff?")
        self.assertRegex(c["sentence"], r"I found \d+ passages?")

    def test_twin_dev_data(self):
        for rel, t in long_notes().items():
            self.write(rel, t)
        c = self.card("try", "personal-twin", "notes", "--message", "When is the Acme kickoff?", "--to", "Jordan")
        self.assertTrue(c["preview"][0].startswith("Hi Jordan"), c["preview"])
        self.write("proj/m.py", "def f():\n    return 1\n")
        self.write("proj/test_m.py", "import unittest\nfrom m import f\n\nclass T(unittest.TestCase):\n"
                                     "    def test_f(self):\n        self.assertEqual(f(), 2)\n")
        c = self.card("try", "dev", "proj")
        self.assertIn("tests fail", c["sentence"])
        text, total, rows, _ = messy_csv()
        self.write("orders.csv", text, newline="")
        c = self.card("try", "dev", "proj", later=True)
        rec = os.path.join(self.home, ".openrappter", "record")
        evs = [json.loads(l) for f in os.listdir(rec) for l in open(os.path.join(rec, f), encoding="utf-8")]
        dev = [e for e in evs if e.get("who") == "Dev Pack"][-1]
        self.assertEqual(dev["kind"], "later", "the inbox keeps kind 'later' whatever it is (fix-voice 6082532f)")
        self.assertTrue(dev["refs"] and all(os.path.isfile(r) for r in dev["refs"]),
                        "grok-r6: --later must reach `openrappter inbox`, which needs a file to open")
        self.assertEqual(c["next"]["command"], "openrappter inbox", "grok-r7: later work points to the inbox, not to approving now")
        out = self.pack("try", "dev", "proj", "--later", ok=False)
        self.assertIn("It'll be waiting in your inbox next time: openrappter inbox", out)
        self.assertNotRegex(out.lower(), r"approve")
        c = self.card("try", "data", "orders.csv", later=True)
        self.assertIn(f"{rows} rows", c["sentence"])

    def test_company_and_content_have_their_own_sentence(self):
        c = self.card("hatch", "A shared grocery list for roommates that splits the bill automatically.")
        self.assertRegex(c["sentence"], r"^I turned your idea into ")
        self.assertTrue(c["open"].endswith("PLAN.md"))
        rec = os.path.join(self.home, ".openrappter", "record")
        refs = [r for f in os.listdir(rec) for l in open(os.path.join(rec, f), encoding="utf-8")
                for r in json.loads(l).get("refs", [])]
        self.assertTrue(any(r.endswith("PLAN.md") for r in refs) and any(r.endswith("CLAIMS.md") for r in refs),
                        "hatch files never reach the record, so the inbox can't show them")
        c = self.card("clip", example=True)
        self.assertRegex(c["sentence"], r"^I cut your last run into a \d+-second vertical clip")

    def test_examples_and_launch_still_make_a_card(self):
        self.card("try", "daily-ops", example=True)
        self.card("try", "launch", example=True)
        self.write("grant.md", "# Reading Buddies\n\nReading Buddies raised scores by 8% in the pilot.\n")
        self.write("brief.md", "Reading Buddies raised scores by 12% in the pilot.\n")
        self.card("try", "launch", "--import", "grant.md", "--claims", "brief.md")


if __name__ == "__main__":
    unittest.main(verbosity=2)
