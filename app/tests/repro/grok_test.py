"""Research and Personal Twin on real input, "Grok Bot good": messy files, a large case, and results that persist
between runs.

  python3 tests/repro/grok_test.py
"""
import json
import os
import random
import re
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from exact_test import ExactRepro  # noqa: E402
from repro_test import long_notes  # noqa: E402

MASCOTS = "otter heron badger lynx walrus gecko marmot puffin ibis tapir okapi quokka narwhal yak koala".split()
PRIZES = "golden silver crystal velvet copper amber ivory jade cobalt scarlet onyx pearl ruby topaz opal".split()
CITIES = ["Lisbon", "Porto", "Madrid", "Lyon", "Turin", "Ghent", "Bergen", "Cork", "Graz", "Brno"]


def research_corpus(seed=3, files=120, facts=40):
    """120 messy source files (md and txt, headings, quotes, bullets, blank lines). Returns (files, true facts)."""
    rnd = random.Random(seed)
    out, truth = {}, []
    for i in range(files):
        ext = "md" if i % 3 else "txt"
        body = [f"# Field notes {i:03d}", "", "> quoted from a call, not ours", ""]
        body += [f"- Visited site {rnd.randint(1, 99)} and wrote it up." for _ in range(rnd.randint(5, 15))]
        out[f"src/{'a' if i < 60 else 'b'}/notes-{i:03d}.{ext}"] = body
    for k in range(facts):
        city = CITIES[k % len(CITIES)]
        n = 100 + 7 * k
        line = f"The {city} depot {k} handled {n:,} parcels in March."
        idx = (k * 3) % files
        f = f"src/{'a' if idx < 60 else 'b'}/notes-{idx:03d}.{'md' if idx % 3 else 'txt'}"
        out[f] += ["", line]
        truth.append((city, k, n))
    return {k: "\n".join(v) + "\n" for k, v in out.items()}, truth


def messy_claims(truth):
    """50 claims in a messy brief: headings, numbered and bulleted lines without full stops, a footnote mark, a
    paragraph of several sentences. 20 true, 15 with a wrong number, 15 about nothing in the sources."""
    lines = ["# Brief for the board", "", "## Numbers", ""]
    want = {}
    for j, (city, k, n) in enumerate(truth[:20]):
        c = f"The {city} depot {k} handled {n:,} parcels in March"
        lines.append(f"{j + 1}. {c}[{j + 1}]" if j % 2 else f"- {c}")
        want[c] = "verified"
    para = []
    for city, k, n in truth[20:35]:
        c = f"The {city} depot {k} handled {n + 50:,} parcels in March."
        para.append(c)
        want[c.rstrip(".")] = "contradicted"
    lines += ["", " ".join(para[:8]), " ".join(para[8:]), ""]
    for j in range(15):
        c = f"Our {MASCOTS[j]} mascot won the {PRIZES[j]} award"
        lines.append(f"* {c}")
        want[c] = "unsupported"
    return "\n".join(lines) + "\n", want


class Research(ExactRepro):
    def verdicts(self, out):
        got = {}
        for m in re.finditer(r"^\s*(VERIFIED|CONTRADICTED|UNSUPPORTED)\s+(.+?)\s{2}[\[(]", out, re.M):
            got[re.sub(r"\[\d+\]$", "", m.group(2)).rstrip(".")] = m.group(1).lower()
        return got

    def test_messy_brief_against_120_files(self):
        files, truth = research_corpus()
        for rel, t in files.items():
            self.write(rel, t)
        brief, want = messy_claims(truth)
        self.write("brief.md", brief)
        out = self.pack("try", "research", "src", "--claims", "brief.md")
        self.guard(out)
        got = self.verdicts(out)
        missing = {c: v for c, v in want.items() if got.get(c) != v}
        self.assertEqual(missing, {}, f"{len(missing)} claims wrong or missing")
        self.assertIn("20 verified, 15 contradicted, 15 unsupported", out)
        self.assertNotRegex(out, r"(?i)verified.*quoted from a call")
        for m in re.finditer(r"VERIFIED\s+.*\[(.+?)\]$", out, re.M):
            self.assertRegex(m.group(1), r"^[ab]/notes-\d{3}\.(md|txt):\d+$")

    def test_results_persist_and_rerun_says_what_changed(self):
        files, truth = research_corpus()
        for rel, t in files.items():
            self.write(rel, t)
        brief, want = messy_claims(truth)
        self.write("brief.md", brief)
        self.pack("try", "research", "src", "--claims", "brief.md")
        self.write("src/b/new-report.md", "# New\n\nOur lynx mascot won the velvet award, per the log.\n")
        out = self.pack("first-run", "research", "--claims", "brief.md")
        self.guard(out)
        self.assertRegex(out, r"(?i)since last time: 1 changed")
        self.assertRegex(out, r"(?i)lynx mascot won the velvet award.*unsupported\s*->\s*verified")
        hist = os.path.join(self.home, "OpenRappter", "research", "claims-history.json")
        with open(hist, encoding="utf-8") as f:
            runs = json.load(f)
        self.assertEqual(len(runs), 2)
        self.assertEqual(len(runs[-1]["results"]), 50)


def email_notes():
    notes = {k: v for k, v in long_notes().items()}
    for i in range(40):
        notes[f"notes/mail/thread-{i:02d}.txt"] = (
            f"From: Priya <priya@example.com>\nTo: Sam <sam@example.com>\nSubject: Re: week {i}\n\n"
            f"Hi Sam,\n\nThanks, all on track for week {i}.\n\nCheers,\nPriya\n\n"
            f"> On Mon, Sam wrote:\n> Hey Priya, the Acme budget is 99,000 dollars for the pilot.\n> Yo, ttyl\n")
    return notes


class Twin(ExactRepro):
    MSG = "Hi Priya, what is the Acme budget? And when is the Acme kickoff?"

    def setup_notes(self):
        for rel, t in email_notes().items():
            self.write(rel, t)

    def test_quoted_mail_is_not_my_voice_or_my_facts(self):
        self.setup_notes()
        out = self.pack("try", "personal-twin", "notes", "--message", self.MSG, "--to", "Jordan")
        self.guard(out)
        draft = out.split("Draft reply:", 1)[1]
        self.assertIn("Hi Jordan", draft)
        self.assertIn("14 January", draft)
        self.assertNotIn("99,000", draft, "someone else's quoted words became my facts")
        self.assertNotIn("Yo", draft)
        self.assertNotIn("Subject:", draft)
        self.assertRegex(out, r"(?i)not in your notes.*acme budget")

    def test_answer_once_and_it_is_remembered(self):
        self.setup_notes()
        self.pack("try", "personal-twin", "notes", "--message", self.MSG)
        out = self.pack("first-run", "personal-twin", "--message", self.MSG,
                        "--remember", "The Acme budget is 40,000 euros for the pilot.")
        self.assertIn("40,000 euros", out.split("Draft reply:", 1)[1])
        self.assertNotRegex(out, r"(?i)not in your notes")
        out3 = self.pack("first-run", "personal-twin", "--message", self.MSG)
        self.assertIn("40,000 euros", out3.split("Draft reply:", 1)[1], "forgot the answer I gave last time")
        self.guard(out3)
        drafts = os.path.join(self.home, "OpenRappter", "personal-twin", "drafts")
        self.assertGreaterEqual(len(os.listdir(drafts)), 3, "each draft should be kept, not overwritten")


class Lena(ExactRepro):
    """mini-r3 a3-lena (P0): a news brief against two one-line source files: paraphrase + number variants."""

    def setup_files(self):
        self.write("src/budget.txt", "FY2025 budget: $4.48B, up 8% from FY2024 ($4.15B).\n")
        self.write("src/transit.txt", "Average weekday ridership 2024: 1.21 million.\n")
        self.write("brief.md", "City budget grew 12% in 2025.\nTransit ridership hit 1.2M daily in 2024.\nThe mayor was elected in 2021.\n")

    def test_brief_gets_real_verdicts(self):
        self.setup_files()
        out = self.pack("try", "research", "src", "--claims", "brief.md")
        self.assertRegex(out, r"CONTRADICTED\s+City budget grew 12% in 2025.*budget\.txt:1.*8%")
        self.assertRegex(out, r"VERIFIED\s+Transit ridership hit 1\.2M daily in 2024.*transit\.txt:1")
        self.assertRegex(out, r"UNSUPPORTED\s+The mayor was elected in 2021")

    def test_multi_part_question_finds_every_file(self):
        self.setup_files()
        out = self.pack("try", "research", "src", "--ask", "Did the city budget grow 12% in 2025, did transit ridership "
                        "hit 1.2M daily in 2024, and was the mayor elected in 2021?")
        self.assertIn("budget.txt:1", out)
        self.assertIn("transit.txt:1", out)


if __name__ == "__main__":
    unittest.main(verbosity=2)
