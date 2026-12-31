"""Every pack's first result in under 10 s on the large cases (time_to_wow_s from the run's own JSON).

  python3 tests/repro/speed_test.py
"""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from exact_test import ExactRepro  # noqa: E402
from grok_test import email_notes, messy_claims, research_corpus  # noqa: E402
from repro_test import messy_csv, messy_todo  # noqa: E402

BUDGET_S = 10


class Speed(ExactRepro):
    def timed(self, *args):
        out = self.pack("try", *args, "--json", ok=False)
        res = json.loads(out[out.index("{"):])
        print(f"\n    {args[0]}: first result in {res['time_to_wow_s']} s", file=sys.stderr)
        self.assertLess(res["time_to_wow_s"], BUDGET_S)
        return res

    def test_all_packs_on_large_inputs(self):
        self.write("todo.md", messy_todo()[0], newline="")
        files, truth = research_corpus()
        for rel, t in files.items():
            self.write(rel, t)
        self.write("brief.md", messy_claims(truth)[0])
        for rel, t in email_notes().items():
            self.write(rel, t)
        self.write("orders.csv", messy_csv()[0], newline="")
        for i in range(150):
            self.write(f"proj/mod_{i:03d}.py", f"def f{i}(x):\n    return x + {i}\n")
        self.write("proj/test_m.py", "import unittest\nfrom mod_001 import f1\n\nclass T(unittest.TestCase):\n"
                                     "    def test_a(self):\n        self.assertEqual(f1(1), 2)\n")
        self.timed("daily-ops", "todo.md", "--date", "2026-12-17")
        self.timed("research", "src", "--claims", "brief.md")
        self.timed("research", "src", "--claims", "brief.md")  # a rerun on the same 120 files
        self.timed("personal-twin", "notes", "--message", "When is the Acme kickoff?")
        self.timed("data", "orders.csv")
        self.timed("dev", "proj")
        self.timed("launch", "--import", "src", "--claims", "brief.md")
        self.timed("company")
        self.timed("content")


if __name__ == "__main__":
    unittest.main(verbosity=2)
