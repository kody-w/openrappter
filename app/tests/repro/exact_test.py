"""Panel-1 friction #2, #3, #4, #6, #7: each Repro command from the panel report, run exactly as written, plus the
same command on a large input. The one input rule: if the person gives --import or a positional path, the pack uses
it; the demo runs only when no input is given. Every run with input is checked for the built-in demo's phrases.

  python3 tests/repro/exact_test.py                       # this checkout
  REPRO_PACKS=OLD/packs python3 tests/repro/exact_test.py # an old build (each repro must fail)
"""
import datetime as dt
import os
import re
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from repro_test import Repro, long_notes, messy_csv, messy_todo  # noqa: E402

DEMO_PHRASES = ("build server", "q3 budget", "slug.py", "alex offsite", "project-history.md", "usage-survey.md")


class ExactRepro(Repro):
    def guard(self, out):
        low = out.lower()
        for w in DEMO_PHRASES:
            self.assertNotIn(w, low, f"user input given, but the output has the demo phrase {w!r}")

    def notes(self, folder="notes"):
        for rel, t in long_notes().items():
            self.write(rel.replace("notes/", folder + "/", 1), t)

    def sources(self, folder):
        self.notes(folder)
        return folder


class DailyOps(ExactRepro):
    """#2: pack try daily-ops --import todo.txt --date 2026-12-17 && pack first-run daily-ops --date 2026-12-18"""

    def run_repro(self, name):
        a = self.pack("try", "daily-ops", "--import", name, "--date", "2026-12-17")
        b = self.pack("first-run", "daily-ops", "--date", "2026-12-18")
        self.guard(a)
        self.guard(b)
        return a, b

    def test_exact_repro(self):
        self.write("todo.txt", "renew passport !!\ncall the landlord tomorrow\n[x] paid rent\nwater plants\n")
        a, b = self.run_repro("todo.txt")
        self.assertIn("renew passport", a)
        self.assertLess(a.find("renew passport"), a.find("water plants"))
        self.assertIn("call the landlord", b)
        self.assertNotIn("paid rent", b)
        self.assertTrue(os.path.isfile(os.path.join(self.home, "OpenRappter", "daily-ops", "plan-2026-12-18.md")))

    def test_exact_repro_large(self):
        text, ref, today, tomorrow = messy_todo()
        self.assertEqual(ref, dt.date(2026, 12, 17))
        self.assertGreaterEqual(text.count("\n"), 150)
        self.write("todo.txt", text, newline="")
        a, b = self.run_repro("todo.txt")
        self.assertIn(f"{len(today)} things for today", a)
        for t in tomorrow[:5]:
            self.assertIn(t, b)


class Research(ExactRepro):
    """#3: pack try research --import sources && pack first-run research --claims post.md
       and pack try research --import ./src --claims ./brief.md"""

    CLAIMS = ("The Acme kickoff is on 14 January in the Lisbon office.\n"
              "The Acme pilot shipped 2,000 lb of samples to 3 client sites.\n"
              "Acme doubled its revenue last year.\n")

    def check(self, out):
        self.guard(out)
        self.assertRegex(out, r"(?i)verified.*kickoff.*week-52\.md:\d+")
        self.assertRegex(out, r"(?i)contradicted.*2,000 lb")
        self.assertRegex(out, r"(?i)unsupported.*doubled its revenue")

    def test_exact_repro_import_then_claims(self):
        self.sources("sources")
        self.write("post.md", self.CLAIMS)
        self.guard(self.pack("try", "research", "--import", "sources"))
        self.check(self.pack("first-run", "research", "--claims", "post.md"))

    def test_exact_repro_src_and_brief(self):
        self.sources("src")
        self.write("brief.md", self.CLAIMS)
        self.check(self.pack("try", "research", "--import", "./src", "--claims", "./brief.md"))

    def test_exact_repro_large(self):
        self.sources("src")
        filler = [f"The team met on day {i} and noted nothing about Acme numbers." for i in range(200)]
        self.write("brief.md", "\n".join(filler[:20]) + "\n" + self.CLAIMS + "\n".join(filler[20:]) + "\n")
        self.check(self.pack("try", "research", "--import", "./src", "--claims", "./brief.md"))


class PersonalTwin(ExactRepro):
    """#4: pack try personal-twin --import notes && pack first-run personal-twin
       and pack install personal-twin --import notes && pack first-run personal-twin"""

    def test_exact_repro_try(self):
        self.notes()
        self.guard(self.pack("try", "personal-twin", "--import", "notes"))
        self.guard(self.pack("first-run", "personal-twin"))

    def test_exact_repro_install(self):
        self.notes()
        self.guard(self.pack("install", "personal-twin", "--import", "notes"))
        self.guard(self.pack("first-run", "personal-twin"))

    def test_exact_repro_large_with_message(self):
        self.notes()
        self.pack("install", "personal-twin", "--import", "notes")
        out = self.pack("first-run", "personal-twin", "--message", "When is the Acme kickoff?", "--to", "Jordan")
        self.guard(out)
        self.assertIn("Hi Jordan", out)
        self.assertIn("14 January", out)


class Dev(ExactRepro):
    """#6: pack try dev --import proj; pack first-run dev proj   and   pack try dev --root proj && pack install dev"""

    def project(self, extra=0):
        self.write("proj/stats.py", "def average(xs):\n    return sum(xs) / (len(xs) - 1)\n")
        self.write("proj/test_stats.py", "import unittest\nfrom stats import average\n\nclass T(unittest.TestCase):\n"
                                         "    def test_average(self):\n        self.assertEqual(average([2, 4]), 3)\n")
        for i in range(extra):
            self.write(f"proj/mod_{i:03d}.py", f"def f{i}(x):\n    return x + {i}\n")
        return self.snapshot()

    def snapshot(self):
        root = os.path.join(self.home, "proj")
        return sorted(os.path.relpath(os.path.join(d, f), root) for d, _, fs in os.walk(root) for f in fs)

    def check(self, out, before):
        self.guard(out)
        self.assertIn("test_average", out)
        self.assertRegex(out, r"(?i)not verified|fail")
        self.assertEqual(self.snapshot(), before, "wrote into the project folder")

    def test_exact_repro_import_then_positional(self):
        before = self.project()
        a = self.pack("try", "dev", "--import", "proj", ok=False)
        self.guard(a)
        self.assertNotRegex(a, r"imported_files: 0\b")
        self.check(self.pack("first-run", "dev", "proj", ok=False), before)

    def test_exact_repro_root(self):
        before = self.project()
        self.check(self.pack("try", "dev", "--root", "proj", ok=False), before)
        self.check(self.pack("install", "dev", ok=False) + self.pack("first-run", "dev", "proj", ok=False), before)

    def test_try_dev_positional_large(self):
        before = self.project(extra=150)
        self.check(self.pack("try", "dev", "./proj", ok=False), before)


class Launch(ExactRepro):
    """#7: pack try launch --import ./src --claims ./brief.md
       and pack first-run launch --readme grant.md --claims grant.md"""

    GRANT = ("# Reading Buddies\n\nReading Buddies raised scores by 8% in the pilot.\n"
             "The program reached 1.21 million students in 2025.\n"
             "Volunteers read with every child for twenty minutes each school day.\n")
    BRIEF = ("Reading Buddies raised scores by 12% in the pilot.\n"
             "The program reached 1.2M students in 2025.\n"
             "Each school day, every child reads with a volunteer for 20 minutes.\n"
             "Reading Buddies won a national prize.\n")

    def verdicts_first(self, out):
        k = out.lower().find("contradicted")
        self.assertGreaterEqual(k, 0, out)
        h = out.find("Show HN")
        self.assertTrue(h < 0 or k < h, "verdicts buried after the drafts")

    def test_exact_repro_src_and_brief(self):
        self.write("src/grant.md", self.GRANT)
        self.write("brief.md", self.BRIEF)
        out = self.pack("try", "launch", "--import", "./src", "--claims", "./brief.md", ok=False)
        self.guard(out)
        self.assertRegex(out, r"(?i)contradicted.*12%")
        self.assertRegex(out, r"(?i)verified.*1\.2M")
        self.assertRegex(out, r"(?i)verified.*20 minutes")
        self.assertRegex(out, r"(?i)unsupported.*national prize")
        self.verdicts_first(out)

    def test_exact_repro_readme_is_claims_never_self_verifies(self):
        self.write("grant.md", self.GRANT)
        out = self.pack("first-run", "launch", "--readme", "grant.md", "--claims", "grant.md", ok=False)
        self.guard(out)
        self.assertNotRegex(out, r"(?i)verified.*8%")
        self.assertRegex(out, r"(?i)(own source|same file|cannot check|no other source|unsupported)")

    def test_exact_repro_large(self):
        rows = [f"District {i} enrolled {100 + i} students." for i in range(300)]
        self.write("src/grant.md", self.GRANT + "\n".join(rows) + "\n")
        self.write("brief.md", self.BRIEF + "District 250 enrolled 351 students.\nDistrict 7 enrolled 107 students.\n")
        out = self.pack("try", "launch", "--import", "./src", "--claims", "./brief.md", ok=False)
        self.guard(out)
        self.assertRegex(out, r"(?i)contradicted.*District 250")
        self.assertRegex(out, r"(?i)verified.*District 7 ")
        self.verdicts_first(out)


class DataLarge(ExactRepro):
    def test_data_300_rows(self):
        text, total, rows, top = messy_csv()
        self.write("orders.csv", text, newline="")
        out = self.pack("try", "data", "--import", "orders.csv")
        self.guard(out)
        self.assertIn(f"{rows} rows", out)
        self.assertIn(f"{total:,.2f}", out)


if __name__ == "__main__":
    unittest.main(verbosity=2)
