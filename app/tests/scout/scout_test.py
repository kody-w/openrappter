"""Scout repros: panel frictions beyond the top 10 (P1/P2 and quiet failures), one test per friction.

Every test fails on v3.9.0 and carries a large real-world case. HOME points at a scratch folder inside this repo and
the mind at a dead local port, so nothing touches a real home or a real Brainstem.

  python3 tests/scout/scout_test.py                                   # this checkout
  REPRO_PACKS=old/packs REPRO_BIN=old/openrappter python3 tests/scout/scout_test.py   # another build
  python3 tests/scout/scout_test.py Hatch                              # one lane's tests

Classes are named by owning lane: Packs (fix-packs), Hatch (fix-hatch), SignIn (fix-signin), Voice (fix-voice),
FrontDesk (front-desk).
"""
import json
import os
import random
import re
import shutil
import socket
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
PACKS = os.path.abspath(os.environ.get("REPRO_PACKS") or os.path.join(REPO, "packs"))
BIN = os.path.abspath(os.environ.get("REPRO_BIN") or os.path.join(REPO, "target", "release", "openrappter"))
SCRATCH = os.path.join(HERE, ".scratch", "runs")
DEMO_WORDS = ("project-history.md", "usage-survey.md", "Build server", "Q3 budget", "slug.py", "offsite")


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


def terminal_inbox(test):
    """Old builds open the app face for `inbox`; never run it there (no windows overnight). Fail instead."""
    rc, out = test.orp("--help")
    if "inbox" not in out:
        test.fail("this build has no terminal inbox (`inbox` not in --help); not running it, it may open a window")


class Scout(unittest.TestCase):
    def setUp(self):
        self.home = os.path.join(SCRATCH, type(self).__name__ + "." + self.id().rsplit(".", 1)[-1])
        shutil.rmtree(self.home, ignore_errors=True)
        os.makedirs(self.home)
        dead = free_port()
        self.env = {k: v for k, v in os.environ.items() if k not in ("GITHUB_TOKEN", "GH_TOKEN", "COPILOT_GITHUB_TOKEN")}
        self.env.update(HOME=self.home, USERPROFILE=self.home, OPENRAPPTER_MIND=f"http://127.0.0.1:{dead}",
                        OPENRAPPTER_OWN_PORT=str(dead), OPENRAPPTER_OWN_MIND="1", OPENRAPPTER_NO_LOGIN_ITEM="1",
                        OPENRAPPTER_NO_SIDE_EFFECTS="1", OPENRAPPTER_TEST="1", OPENRAPPTER_PACKS=PACKS,
                        PYTHONDONTWRITEBYTECODE="1", GH_CONFIG_DIR=os.path.join(self.home, ".gh"))

    def tearDown(self):
        shutil.rmtree(self.home, ignore_errors=True)

    def write(self, rel, text):
        p = os.path.join(self.home, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            f.write(text)
        return p

    def pack(self, *args):
        p = subprocess.run([sys.executable, os.path.join(PACKS, "pack.py"), *args], cwd=self.home, env=self.env,
                           capture_output=True, text=True, timeout=300)
        return p.returncode, p.stdout + p.stderr

    def orp(self, *args):
        p = subprocess.run([BIN, *args], cwd=self.home, env=self.env, capture_output=True, text=True, timeout=120,
                           stdin=subprocess.DEVNULL)
        return p.returncode, p.stdout + p.stderr

    def skills(self, n=40):
        names = [f"team-skill-{i:02d}-{w}" for i, w in enumerate(
            random.Random(3).choices(["standup", "pr-lint", "k8s-check", "release", "triage", "oncall", "deps"], k=n))]
        for nm in names:
            self.write(f"myskills/{nm}/SKILL.md", f"---\nname: {nm}\ndescription: Helps with {nm}.\n---\nDo {nm} carefully.\n")
            rc, out = self.orp("--add", f"myskills/{nm}/SKILL.md")
            self.assertEqual(rc, 0, out)
        return names

    def files_under(self, d):
        return [os.path.relpath(os.path.join(a, n), d) for a, _, ns in os.walk(d) for n in ns]


# ---------------- fix-packs: pack input ----------------

class Packs(Scout):
    def test_import_dot_skips_hidden_and_tool_folders(self):
        """a1-priya P1: `pack try research --import .` copied 102 files including .openrappter/ state into sources/."""
        for i in range(120):
            self.write(f"notes/note-{i:03d}.md", f"# Note {i}\nCustomer {i} said onboarding took {i % 9 + 2} days.\n")
        for i in range(300):
            self.write(f".openrappter/synapse/homes/{i:04x}/memory/n{i}.json", json.dumps({"text": f"internal {i}"}))
        for i in range(150):
            self.write(f".git/objects/{i:02x}/readme.txt", "git object")
            self.write(f"node_modules/pkg{i}/README.md", "# a dependency readme")
        self.write(".venv/lib/site/README.txt", "venv")
        self.pack("try", "research", "--import", ".")
        homes = os.path.join(self.home, ".openrappter", "synapse", "homes")
        copied = [f for d in os.listdir(homes) if os.path.isdir(os.path.join(homes, d, "sources"))
                  for f in self.files_under(os.path.join(homes, d, "sources"))]
        bad = [f for f in copied if re.search(r"(^|/)(\.openrappter|\.git|node_modules|\.venv)(/|$)", f)]
        self.assertEqual(bad[:5], [], f"{len(bad)} hidden/tool files copied into sources/")
        self.assertGreaterEqual(sum(f.startswith("notes/") for f in copied), 120)

    def test_plain_txt_lines_become_separate_items(self):
        """b1-dev P2: a multi-line errands.txt is stored as ONE concatenated note in pack_notes.json."""
        rnd = random.Random(11)
        errands = [f"{rnd.choice(['pay', 'call', 'buy', 'return', 'book'])} {rnd.choice(['vet', 'landlord', 'tyres', 'gift', 'dentist'])} {i}"
                   for i in range(250)]
        self.write("errands.txt", "\n".join(errands) + "\n")
        self.pack("try", "daily-ops", "--import", "errands.txt", "--date", "2026-12-17")
        notes = []
        for a, _, ns in os.walk(os.path.join(self.home, ".openrappter")):
            if "pack_notes.json" in ns:
                with open(os.path.join(a, "pack_notes.json"), encoding="utf-8") as f:
                    notes += json.load(f)
        texts = [n.get("text", "") for n in notes]
        self.assertFalse(any(len(t) > 400 for t in texts), "a multi-line file was kept as one long note")
        self.assertGreaterEqual(sum(t in errands for t in texts), 245, "each line should be its own errand")

    def test_no_wow_when_my_files_were_ignored(self):
        """a3-lena P2 quiet failure: WOW and "wow": true are printed while the canned demo replaces my sources."""
        for i in range(60):
            self.write(f"src/interview-{i:02d}.md", f"# Interview {i}\nParticipant {i} pays {20 + i} euros a month.\n")
        claims = [f"Participant {i} pays {20 + i} euros a month." for i in range(40)]
        self.write("brief.md", "\n".join(f"- {c}" for c in claims) + "\n")
        rc, out = self.pack("try", "research", "--import", "src", "--claims", "brief.md")
        replayed = [w for w in DEMO_WORDS if w in out]
        with open(os.path.join(self.home, ".openrappter", "synapse", "packs", "research.first-run.json"), encoding="utf-8") as f:
            res = json.load(f)
        if replayed:
            self.assertFalse(res["wow"], f"wow claimed on the built-in demo ({replayed})")
            self.assertNotIn("\nWOW", out)

    def test_launch_rerun_does_not_reuse_stale_evidence(self):
        """c2-ola P1: re-running launch reuses old --import files in checker/sources/, so an idea file self-verifies."""
        promises = [f"Splits bill {i} automatically between {i % 5 + 2} roommates." for i in range(40)]
        self.write("idea.txt", "\n".join(promises) + "\n")
        self.write("README-v1.md", "# SharedGrocery\n\nA shared grocery list.\n")
        self.pack("try", "launch", "--readme", "README-v1.md", "--import", "idea.txt")
        self.write("README.md", "# SharedGrocery\n\nA shared grocery list. Bill splitting is not built yet.\n")
        self.write("claims.md", "\n".join(f"- {p}" for p in promises) + "\n")
        rc, out = self.pack("try", "launch", "--readme", "README.md", "--claims", "claims.md")
        stale = [l for l in out.splitlines() if l.strip().startswith("VERIFIED") and "idea.txt" in l]
        self.assertEqual(stale[:3], [], f"{len(stale)} claims verified by last run's idea.txt")

    def test_claims_file_as_readme_does_not_self_verify(self):
        """d3-ana P1: `--readme grant.md --claims grant.md` verifies every false number against itself."""
        rnd = random.Random(5)
        lines = [f"Program {i} served {rnd.randint(100, 9000)} families in 2025." for i in range(60)]
        self.write("grant.md", "# Grant draft\n\n" + "\n".join(f"- {l}" for l in lines) + "\n")
        self.write("report.txt", "Annual report 2025\n" + "\n".join(f"Program {i} served {rnd.randint(100, 9000)} families." for i in range(60)))
        rc, out = self.pack("first-run", "launch", "--readme", "grant.md", "--claims", "grant.md")
        if rc != 0 and "not installed" in out:
            self.pack("install", "launch", "--import", "report.txt")
            rc, out = self.pack("first-run", "launch", "--readme", "grant.md", "--claims", "grant.md")
        selfv = [l for l in out.splitlines() if l.strip().startswith("VERIFIED") and "README.md" in l]
        self.assertLess(len(selfv), 5, f"{len(selfv)} claims verified against the claims file itself")

    def test_pack_help_explains_commands_and_root(self):
        """c4-zoe P1: `pack --help` leaves every subcommand and --root undocumented; people pass their project as --root."""
        rc, out = self.pack("--help")
        self.assertEqual(rc, 0)
        for cmd in ("list", "install", "first-run", "try", "hatch", "clip"):
            self.assertRegex(out, rf"(?m)^\s+{cmd}\b\s+\S", f"subcommand {cmd} has no description")
        self.assertRegex(out, r"--root\s+\S+\s+\S", "--root has no help text")
        for pid in ("dev", "research", "daily-ops", "personal-twin", "launch", "company", "content", "data"):
            self.assertIn(pid, out, f"pack {pid} not named in help")


# ---------------- fix-hatch ----------------

PITCHES = [
    ("A shared grocery list for roommates that splits the bill automatically.", "shared"),
    ("An internal vendor invoice tracker that flags overdue bills and assigns follow-ups.", "internal"),
    ("A private journal for nurses that reminds them to rest after night shifts.", "private"),
    ("A weekly meal planner for busy parents that builds the shopping list.", "weekly"),
    ("A local bakery pre-order page where customers pick a pickup time.", "local"),
    ("A simple tutoring matcher for parents that matches vetted math tutors by budget.", "simple"),
    ("A free budgeting sheet for students that warns before rent is due.", "free"),
    ("An online booking page for a dog groomer that sends reminders.", "online"),
    ("A smart chore chart for families that rotates chores every week.", "smart"),
    ("A personal reading log for book clubs that picks the next book.", "personal"),
    ("A mobile tip calculator for waiters that splits tips by hours.", "mobile"),
    ("A small inventory list for a corner shop that warns when stock is low.", "small"),
]


class Hatch(Scout):
    def test_leading_adjective_is_not_the_noun(self):
        """c2-ola/c3-ben P2: 'shared' becomes 'Adds, lists and completes shareds'; 'internal' -> 'internals'."""
        sys.path.insert(0, os.path.join(PACKS, "agents"))
        import founder_agent, prototyper_agent  # noqa: E401
        bad = []
        for pitch, adj in PITCHES:
            idea = json.loads(founder_agent.FounderAgent().perform(action="hatch", pitch=pitch))
            files = json.loads(prototyper_agent.PrototyperAgent().perform(idea=idea))["files"]
            readme = files.get("README.md", "")
            if re.search(rf"\b{adj}s\b", readme, re.I) or re.search(r"\bis a An?\b", readme):
                bad.append(pitch)
        self.assertEqual(bad, [], f"{len(bad)}/{len(PITCHES)} pitches mangled")

    def test_request_about_my_project_is_not_hatched_into_a_passing_todo_app(self):
        """e2-viktor P1 quiet failure: 'Check the python project in proj' hatches 'CheckPython' whose own tests pass."""
        for i in range(60):
            self.write(f"proj/test_mod{i:02d}.py", "import unittest\nclass T(unittest.TestCase):\n"
                       f"    def test_ok(self):\n        self.assertEqual({i}, {i})\n")
        self.write("proj/test_average.py", "import unittest\nclass T(unittest.TestCase):\n"
                   "    def test_average(self):\n        self.assertEqual(sum([2, 4]) // 3, 3)\n")
        rc, out = self.pack("hatch", "Check the python project in proj and find any failing tests")
        self.assertNotIn("CheckPython", out, "an instruction was hatched as a product")
        self.assertTrue("test_average" in out or re.search(r"pack try dev|not a product idea|looks like a task", out, re.I),
                        "should name the failing test or point to the Dev Pack")


# ---------------- fix-signin ----------------

class SignIn(Scout):
    def test_say_sign_me_in_gives_a_terminal_path(self):
        """e3-mei P1: the product's own hint 'say sign me in' dead-ends with 'Try again in a minute' in a terminal."""
        for phrase in ("sign me in", "Sign me in please", "how do I sign in?", "log in"):
            rc, out = self.orp("--say", phrase)
            self.assertNotIn("Try again in a minute", out, phrase)
            self.assertNotIn("open my menu", out, phrase)
            self.assertRegex(out, r"openrappter --[a-z-]+", f"{phrase!r}: no command to type")


# ---------------- fix-voice: output, record, inbox ----------------

class Voice(Scout):
    def test_help_take_back_works_as_written(self):
        """b2-hana/c5-arjun P2: help says '(--take-back undoes it)' but bare --take-back exits 2."""
        self.skills(40)
        os.makedirs(os.path.join(self.home, ".claude", "skills"))
        self.orp("--give", "all")
        rc, out = self.orp("--take-back")
        _, help_ = self.orp("--help")
        self.assertTrue(rc == 0 or "--take-back all" in help_, f"rc={rc}: {out[:200]}")

    def test_feedback_is_in_help_and_feedback_help_works(self):
        """e1-nora P1: --feedback is missing from --help; `--feedback help` exits 2."""
        _, help_ = self.orp("--help")
        self.assertIn("--feedback", help_)
        rc, out = self.orp("--feedback", "help")
        self.assertEqual(rc, 0, out)
        for sub in ("on", "off", "show", "export", "clear"):
            self.assertIn(sub, out)

    def test_shelf_names_what_it_keeps(self):
        """b2-hana P2: --shelf says '40 skills kept.' and nothing else."""
        names = self.skills(40)
        rc, out = self.orp("--shelf")
        missing = [n for n in names if n not in out]
        self.assertEqual(missing[:3], [], f"{len(missing)}/40 kept skills not named")

    def test_record_shows_adds(self):
        """b2-hana P2: 40 --add calls and --record says 'Nothing in the record for that time.'"""
        names = self.skills(40)
        rc, out = self.orp("--record")
        self.assertNotIn("Nothing in the record", out)
        self.assertGreaterEqual(sum(n in out for n in names), 40)

    def test_give_to_one_tool_scopes_or_refuses(self):
        """c5-arjun P2 quiet failure: --give all --to copilot silently gives to every tool."""
        self.skills(40)
        os.makedirs(os.path.join(self.home, ".claude", "skills"))
        os.makedirs(os.path.join(self.home, ".copilot", "skills"))
        rc, out = self.orp("--give", "all", "--to", "copilot")
        given_claude = os.listdir(os.path.join(self.home, ".claude", "skills"))
        self.assertTrue(rc != 0 or not given_claude, f"--to copilot wrote {len(given_claude)} skills into Claude Code")

    def test_give_dry_run_lists_paths_and_writes_nothing(self):
        """c5-arjun P2: --give --dry-run exits 2; --give never prints where it writes."""
        names = self.skills(40)
        os.makedirs(os.path.join(self.home, ".claude", "skills"))
        rc, out = self.orp("--give", "all", "--dry-run")
        self.assertEqual(rc, 0, out[:300])
        self.assertEqual(os.listdir(os.path.join(self.home, ".claude", "skills")), [])
        self.assertGreaterEqual(sum(os.path.join(".claude", "skills", n) in out for n in names), 40)

    def test_welcome_help_shows_subcommands(self):
        """e3-mei P1: `--welcome --help` hides pick/hatch/watch until a usage error."""
        rc, out = self.orp("--welcome", "--help")
        for sub in ("pick", "hatch", "watch", "stats"):
            self.assertRegex(out, rf"--welcome {sub}\b", f"--welcome {sub} not shown")

    def test_welcome_pick_file_accepts_a_folder(self):
        """b4-rita P1: `--welcome pick coding openclaw --file proj` fails 'Is a directory (os error 21)'."""
        for i in range(80):
            self.write(f"proj/pkg/mod{i:02d}.py", f"def f{i}(x):\n    return x + {i}\n")
        rc, out = self.orp("--welcome", "pick", "coding", "openclaw", "--file", "proj")
        self.assertNotIn("os error", out)
        self.assertEqual(rc, 0, out[:300])

    def test_pack_run_ends_with_a_next_step_not_a_rooms_path(self):
        """e3-mei P1: every pack run ends 'Rooms are in .../synapse/homes.' with no next command or output file."""
        for i in range(60):
            self.write(f"notes/n{i:02d}.md", f"# Source {i}\nRevenue grew {i}% in quarter {i % 4 + 1}.\n")
        rc, out = self.pack("try", "research", "--import", "notes")
        tail = "\n".join(out.strip().splitlines()[-6:])
        self.assertNotRegex(tail, r"Rooms are in \S+homes\.?\s*$")
        self.assertRegex(tail, r"(pack|openrappter) [a-z-]+", "no next command in the last lines")


# ---------------- front-desk: natural-language entry ----------------

class FrontDesk(Scout):
    def remember_many(self, n=150):
        items = [f"errand {i:03d} {w}" for i, w in enumerate(random.Random(9).choices(
            ["call mom", "email accountant re Q4", "renew passport", "pay gas bill", "book dentist"], k=n))]
        for it in items:
            rc, out = self.orp("--say", f"remember: {it}")
            self.assertIn("remember", out.lower())
        return items

    def test_offline_fix_forget_and_paraphrased_recall(self):
        """a4-sam/b1-dev P1 + e4-raj P2: "that's wrong, X is done" can't match; "forget X" and "what are my notes?"
        hit the sign-in wall, though "I'll remember that" was promised offline."""
        items = self.remember_many(150)
        _, out = self.orp("--say", f"that's wrong, {items[17]} is done")
        self.assertNotIn("couldn't tell which", out)
        _, out = self.orp("--say", f"forget {items[42]}")
        self.assertNotIn("sign in", out.lower())
        _, out = self.orp("--say", "what are my notes?")
        self.assertNotIn("sign in", out.lower())
        self.assertIn(items[100], out)
        _, out = self.orp("--say", "what do you remember?")
        self.assertNotIn(items[42], out, "forgotten item still listed")


# ================= panel mini-r1 / mini-aa-r0 / grok-aa-r0 (on 057ba5a0 and 3.9.0) =================

class PacksR1(Scout):
    """fix-packs. Frictions still present on 057ba5a0 (Fix A)."""

    def test_research_claims_match_number_and_phrase_variants(self):
        """a3-lena P0 (mini-r1): '1.2M' vs '1.21 million', '2025' vs 'FY2025' -> UNSUPPORTED; 0 verified yet wow/Proof."""
        rnd = random.Random(21)
        claims, n = [], 40
        for i in range(n):
            riders = rnd.randint(110, 990) / 100
            self.write(f"src/city{i:02d}.txt", f"In FY2025 city {i} transit ridership reached {riders:.2f} million riders.\n"
                       f"The FY2025 budget of city {i} grew {i % 9 + 3}% over FY2024.\n")
            claims.append(f"City {i} ridership hit {riders:.1f}M in 2025.")
            claims.append(f"City {i}'s 2025 budget grew {i % 9 + 13}%.")
        self.write("brief.md", "\n".join(claims) + "\n")
        rc, out = self.pack("try", "research", "src", "--claims", "brief.md")
        ver = len(re.findall(r"(?m)^\s*VERIFIED\s", out))
        con = len(re.findall(r"(?m)^\s*CONTRADICTED\s", out))
        self.assertGreaterEqual(ver, n - 4, f"rounded/abbreviated numbers not matched: {ver}/{n} verified")
        self.assertGreaterEqual(con, n - 4, f"{con}/{n} wrong percentages contradicted")

    def test_research_ask_answers_a_natural_question(self):
        """a5-ines P1, a4-sam P1 (mini-r1): --ask is literal keyword match; "What are Acme's preferences?" -> nothing."""
        for i in range(80):
            self.write(f"notes/client{i:02d}.md", f"# Client{i} glossary\nClient{i} prefers 'user' over 'member'.\n")
        self.write("notes/acme.md", "# Acme glossary\nAcme: always use 'customer', never 'client'. Formal 'usted'. Metric units.\n")
        for q in ("What are Acme's preferences?", "what does acme prefer", "How should I write for Acme?"):
            rc, out = self.pack("try", "research", "notes", "--ask", q)
            self.assertIn("customer", out, q)
            self.assertIn("acme.md", out, q)

    def test_twin_learns_my_sign_off_not_bullets_or_the_clients(self):
        """b5-theo P0 (mini-r1/aa), g2-felix P1 (grok): 'Warm regards, Mr. T' becomes 'Thanks'; '- Jordan' or a bullet
        taken as my sign-off."""
        for i in range(30):
            self.write(f"notes/sent/{i:02d}.txt", f"Dear families,\n\nThis week we cover unit {i}.\n\nWarm regards,\nMr. T\n")
        for i in range(20):
            self.write(f"notes/inbox/{i:02d}.txt", f"Hi Mr. T, quick question about homework {i}?\n- Jordan\n")
        self.write("notes/rates.md", "# Rates\n- Extra lessons are 30 EUR each.\n- Term ends Friday 18 December.\n")
        rc, out = self.pack("try", "personal-twin", "notes", "--to", "families", "--message", "What is the class covering this week?")
        saved = os.path.join(self.home, "OpenRappter", "personal-twin", "draft-reply.md")
        draft = out
        if os.path.exists(saved):
            with open(saved, encoding="utf-8") as f:
                draft = f.read()
        self.assertIn("Mr. T", draft)
        self.assertIn("Warm regards", draft)
        self.assertNotIn("Jordan", draft.strip().splitlines()[-1])
        self.assertNotIn("EUR each", draft.strip().splitlines()[-1])

    def test_dev_finds_failing_pytest_style_tests(self):
        """c1-jun P1 (mini-r1), quiet: plain pytest functions -> 'Ran 0 tests', OK, wow true."""
        for i in range(50):
            self.write(f"proj/tests/test_mod{i:02d}.py", f"def test_ok_{i}():\n    assert {i} + 1 == {i + 1}\n")
        self.write("proj/calc.py", "def average(xs):\n    return sum(xs) // len(xs) + 1\n")
        self.write("proj/tests/test_calc.py", "import sys, os\nsys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))\n"
                   "from calc import average\n\ndef test_average():\n    assert average([2, 4]) == 3\n")
        rc, out = self.pack("try", "dev", "proj")
        self.assertIn("test_average", out, "the one failing test is not named")
        self.assertNotRegex(out, r"(?m)^\s*OK\s*$")

    def test_daily_ops_honours_ticks_in_yesterdays_plan(self):
        """a4-sam P1 (mini-r1): ticking '- [x]' in yesterday's saved plan is ignored next day."""
        items = [f"errand {i:03d} {w}" for i, w in enumerate(random.Random(2).choices(
            ["call vet", "pay rent", "buy tyres", "email school", "book dentist"], k=150))]
        self.write("todo.txt", "\n".join(f"- [ ] {t}" for t in items) + "\n")
        self.pack("try", "daily-ops", "todo.txt", "--date", "2026-12-17")
        plan = os.path.join(self.home, "OpenRappter", "daily-ops", "plan-2026-12-17.md")
        with open(plan, encoding="utf-8") as f:
            text = f.read()
        done = [t for t in items if f"- [ ] {t}" in text][:10]
        self.assertEqual(len(done), 10, "day-1 plan has fewer than 10 items")
        for t in done:
            text = text.replace(f"- [ ] {t}", f"- [x] {t}")
        with open(plan, "w", encoding="utf-8") as f:
            f.write(text)
        rc, out = self.pack("try", "daily-ops", "todo.txt", "--date", "2026-12-18")
        with open(os.path.join(self.home, "OpenRappter", "daily-ops", "plan-2026-12-18.md"), encoding="utf-8") as f:
            plan2 = f.read()
        still = [t for t in done if t in out or f"[ ] {t}" in plan2]
        self.assertEqual(still, [], f"{len(still)}/10 ticked items came back on day 2")
        self.assertGreaterEqual(sum(f"[ ] {t}" in plan2 for t in items if t not in done), 1, "day-2 plan lost open items")

    def test_launch_cites_my_file_name_not_readme(self):
        """a3-lena P1 (mini-aa): `--readme src/budget.txt` is saved as sources/README.md, citations lose the name."""
        for i in range(30):
            self.write(f"src/report{i:02d}.txt", f"Report {i}: program {i} served {100 + i} families in 2025.\n")
        self.write("src/budget.txt", "The FY2025 budget grew 8%.\n")
        self.write("brief.md", "The FY2025 budget grew 8%.\n" + "".join(f"Program {i} served {100 + i} families in 2025.\n" for i in range(30)))
        rc, out = self.pack("first-run", "launch", "--import", "src", "--readme", "src/budget.txt", "--claims", "brief.md")
        if "not installed" in out:
            self.pack("install", "launch", "--import", "src")
            rc, out = self.pack("first-run", "launch", "--readme", "src/budget.txt", "--claims", "brief.md")
        self.assertNotIn("README.md:", out)
        self.assertIn("budget.txt", out)


class HatchR1(Scout):
    def test_pack_name_is_not_hatched_as_a_startup(self):
        """d2-kwame P1 (mini-aa): `pack hatch daily-ops` builds a 'DailyOps' startup instead of opening the pack."""
        for pid in ("daily-ops", "research", "personal-twin", "dev", "data"):
            rc, out = self.pack("hatch", pid)
            self.assertNotIn("Hatch 🥚", out, pid)
            self.assertIn(f"pack try {pid}", out, f"{pid}: should point to the pack")


class VoiceR1(Scout):
    def test_inbox_answers_in_the_terminal(self):
        """b5-theo P1, d1-maria P0 (mini-r1): the printed 'Next: openrappter inbox' hangs 180 s (rc 124) with no mind."""
        self.write("todo.txt", "\n".join(f"- [ ] chore {i}" for i in range(120)) + "\n")
        for d in range(17, 22):
            self.pack("try", "daily-ops", "todo.txt", "--date", f"2026-12-{d}")
        terminal_inbox(self)
        try:
            p = subprocess.run([BIN, "inbox"], cwd=self.home, env=self.env, capture_output=True, text=True, timeout=20,
                               stdin=subprocess.DEVNULL)
        except subprocess.TimeoutExpired:
            self.fail("openrappter inbox did not answer within 20 s")
        self.assertIn("plan-2026-12-21", p.stdout + p.stderr)


class FrontDeskR1(Scout):
    def test_offline_note_and_reminder_phrasings(self):
        """b3-omar/d2-kwame P0-P1 (mini-aa/r1): 'keep a note: X', 'remind me tomorrow to X', 'I finished X' hit the
        sign-in wall; only 'remember ...' works."""
        rnd = random.Random(8)
        notes = [f"unit {i} {rnd.choice(['rent', 'boiler', 'keys', 'lease'])}" for i in range(60)]
        forms = ["keep a note: follow up {}", "remind me tomorrow to follow up {}", "note to self: follow up {}",
                 "don't let me forget to follow up {}"]
        for i, n in enumerate(notes):
            rc, out = self.orp("--say", forms[i % len(forms)].format(n))
            self.assertNotIn("sign in", out.lower(), forms[i % len(forms)])
        rc, out = self.orp("--say", "what do you remember?")
        self.assertGreaterEqual(sum(n in out for n in notes), 60)
        rc, out = self.orp("--say", f"I finished follow up {notes[5]}")
        self.assertNotIn("sign in", out.lower())
        rc, out = self.orp("--say", "what do you remember?")
        self.assertNotIn(notes[5] + "\n", out + "\n")

    def test_text_a_task_leave_come_back_approve(self):
        """grok-aa-r0 all 6 (P0/P1): no way to hand off work in plain words, find it ready later, and approve it."""
        items = [f"task {i:03d} {w}" for i, w in enumerate(random.Random(4).choices(
            ["call landlord", "renew insurance", "book dentist", "pay electric bill", "email coach"], k=150))]
        self.write("todo.md", "\n".join(f"- [ ] {t}" for t in items) + "\n")
        rc, out = self.orp("--say", "Turn todo.md into a plan for the week while I'm in meetings, I'll approve it later.")
        self.assertNotIn("sign in", out.lower(), "hand-off refused")
        rc, later = self.orp("--say", "what's ready for me?")
        self.assertTrue(any(t in later for t in items[:40]), "nothing ready that comes from todo.md")
        rc, ok = self.orp("--say", "approve it")
        self.assertRegex(ok.lower(), r"approved|saved|done")


# ================= panel mini-r2 (train-4 8dafd377) =================

class PacksR2(Scout):
    def test_no_empty_reminders_file_announced(self):
        """b3-omar/d2-kwame P1 (mini-r2), quiet: undated chores carried to tomorrow -> 'Saved to: reminders-*.ics' that is
        an empty VCALENDAR, and no hint that 'due YYYY-MM-DD' is what fills it."""
        self.write("chores.txt", "\n".join(f"- [ ] chore {i:03d}" for i in range(150)) + "\n")
        rc, out = self.pack("try", "daily-ops", "chores.txt", "--date", "2026-12-18")
        self.assertEqual(rc, 0, out[-500:])
        for ics in re.findall(r"(~/\S+?\.ics)", out):
            with open(ics.replace("~", self.home, 1), encoding="utf-8") as f:
                text = f.read()
            self.assertIn("BEGIN:VEVENT", text, f"{ics} announced but empty")

    def test_install_import_keeps_my_dev_project(self):
        """c1-jun P2 (mini-r2): `pack install dev --import README.md` replaces the Dev Pack's project; next run tests 0."""
        for i in range(40):
            self.write(f"proj/test_m{i:02d}.py", f"import unittest\nclass T(unittest.TestCase):\n    def test_ok(self):\n        self.assertTrue(True)\n")
        self.write("proj/test_average.py", "import unittest\nclass T(unittest.TestCase):\n    def test_average(self):\n        self.assertEqual((2 + 4) // 3, 3)\n")
        self.write("conventions.md", "# House rules\n- tabs not spaces\n")
        self.pack("try", "dev", "proj")
        self.pack("install", "dev", "--import", "conventions.md")
        rc, out = self.pack("first-run", "dev")
        self.assertIn("test_average", out, "the Dev Pack forgot my project after importing notes")


class VoiceR2(Scout):
    def runs(self, n):
        self.write("chores.txt", "\n".join(f"- [ ] chore {i}" for i in range(100)) + "\n")
        for d in range(n):
            self.pack("try", "daily-ops", "chores.txt", "--date", f"2026-12-{17 + d}")

    def inbox(self, *a):
        terminal_inbox(self)
        try:
            p = subprocess.run([BIN, "inbox", *a], cwd=self.home, env=self.env, capture_output=True, text=True,
                               timeout=20, stdin=subprocess.DEVNULL)
        except subprocess.TimeoutExpired:
            self.fail(f"inbox {' '.join(a)} hung")
        return p.returncode, p.stdout + p.stderr

    def test_inbox_help_is_help(self):
        """b5-theo P2 (mini-r2): `openrappter inbox --help` ignores --help and lists items."""
        self.runs(5)
        rc, out = self.inbox("--help")
        self.assertNotIn("waiting for you", out)
        for w in ("approve", "edit"):
            self.assertIn(w, out)

    def test_same_run_twice_is_one_inbox_item(self):
        """scout (mini-r2 probe), quiet: re-running the same pack on the same file adds identical inbox items."""
        self.runs(1)
        for _ in range(9):
            self.pack("try", "daily-ops", "chores.txt", "--date", "2026-12-17")
        rc, out = self.inbox()
        self.assertLessEqual(len(re.findall(r"(?m)^\d+\. ", out)), 1, "10 identical runs listed separately")

    def test_welcome_stats_sees_the_first_wow(self):
        """c1-jun P2 (mini-r2): --welcome stats says 'No first wow yet.' after wow:true pack runs."""
        self.runs(5)
        rc, out = self.orp("--welcome", "stats")
        self.assertNotIn("No first wow yet", out)
        self.assertRegex(out, r"(?i)wow\D{0,40}\d+(\.\d+)?\s*s", "no time to first wow shown")


class FrontDeskR2(Scout):
    def test_recall_filters_by_who_and_forget_by_words(self):
        """a5-ines P2 (mini-r2): asking about Acme dumps every note; 'Forget the update for Solis' -> 'I didn't have
        that written down'."""
        clients = ["Acme", "Solis", "Vega", "Orbit", "Kestrel"] + [f"Client{i}" for i in range(40)]
        for c in clients:
            self.orp("--say", f"remember: {c} update: invoice due friday for {c}")
        rc, out = self.orp("--say", "What are Acme's notes?")
        self.assertIn("Acme", out)
        self.assertNotIn("Solis", out, "recall did not filter to Acme")
        rc, out = self.orp("--say", "Forget the update for Solis")
        self.assertNotIn("didn't have that", out)
        rc, out = self.orp("--say", "what do you remember?")
        self.assertNotIn("Solis", out)

    def test_second_reminder_is_saved_not_recalled(self):
        """b3-omar P1 (mini-r2): after one note, 'remind me to X' repeats the old note instead of saving X."""
        self.orp("--say", "remember: call unit 2 re leak")
        for i in range(30):
            rc, out = self.orp("--say", f"remind me to follow up rent unit {i + 3} tomorrow")
        rc, out = self.orp("--say", "what do you remember?")
        self.assertGreaterEqual(sum(f"rent unit {i + 3}" in out for i in range(30)), 30)


# ================= panel mini-r3 (train-5 751f45cf) =================

def todo(n=120, seed=5):
    r = random.Random(seed)
    return [f"chore {i:03d} {r.choice(['pay rent', 'call vet', 'buy milk', 'fix tap', 'mail form'])}" for i in range(n)]


class FrontDeskR3(Scout):
    def test_compound_ask_keeps_the_reminder(self):
        """b3-omar P1 (mini-r3), quiet: 'plan my day from today.txt and set a reminder for tomorrow to X' plans, drops X."""
        self.write("today.txt", "\n".join(f"- [ ] {t}" for t in todo()) + "\n")
        self.orp("--say", "plan my day from today.txt and set a reminder for tomorrow to follow up rent unit 4")
        rc, out = self.orp("--say", "what do you remember?")
        self.assertIn("rent unit 4", out, "the reminder half of the request was dropped")

    def test_clear_a_reminder_in_plain_words(self):
        """d2-kwame P1 (mini-r3): 'I already called my landlord. Clear that reminder.' hits the sign-in wall."""
        others = [f"tomorrow: errand {i} at the {w}" for i, w in enumerate(random.Random(2).choices(["bank", "gym", "post office"], k=40))]
        for o in others:
            self.orp("--say", f"remember: {o}")
        self.orp("--say", "Remind me tomorrow to call my landlord")
        rc, out = self.orp("--say", "I already called my landlord. Clear that reminder.")
        self.assertNotIn("sign in", out.lower())
        rc, out = self.orp("--say", "what do you remember?")
        self.assertNotIn("landlord", out)
        self.assertGreaterEqual(sum(o.split(": ", 1)[1] in out for o in others), 40)

    def test_update_a_note_in_plain_words(self):
        """a5-ines P2 (mini-r3): 'Update Client Solis: metric instead of imperial' leaves the old note."""
        for i in range(30):
            self.orp("--say", f"remember: Client C{i:02d} uses imperial units")
        self.orp("--say", "remember: Client Solis uses imperial units")
        self.orp("--say", "Update Client Solis: they now use metric units instead of imperial units.")
        rc, out = self.orp("--say", "what do you remember about Solis?")
        self.assertIn("metric", out)
        self.assertNotRegex(out, r"Solis uses imperial")

    def test_fix_request_says_it_did_not_fix(self):
        """c1-jun P1 (mini-r3), quiet: 'fix proj/ and prove it' only runs the checker and never says nothing was fixed."""
        for i in range(50):
            self.write(f"proj/test_m{i:02d}.py", f"def test_ok():\n    assert {i} == {i}\n")
        self.write("proj/test_avg.py", "def test_avg():\n    assert (2 + 4) // 3 == 3\n")
        rc, out = self.orp("--say", "fix proj/ and prove the fix with tests")
        self.assertRegex(out.lower(), r"(didn't|did not|can't|cannot|won't|not able to)\W+(\w+\W+){0,3}(fix|change|edit)",
                         "should say plainly that it did not change the code")


class VoiceR3(Scout):
    def test_say_answers_without_receipt_jargon(self):
        """d2-kwame P1, a4-sam P2 (mini-r3): replies end with 'Receipt <hex> ... (sha256 ...) Proof: /…/receipts/<hex>.json'."""
        self.write("today.txt", "\n".join(f"- [ ] {t}" for t in todo()) + "\n")
        for ask in ("plan my day from today.txt", "What are my chores?"):
            rc, out = self.orp("--say", ask)
            self.assertTrue(any(t in out for t in todo()), f"{ask}: no plan from today.txt")
            self.assertNotIn("sha256", out, ask)
            self.assertNotRegex(out, r"Receipt [0-9a-f]{8,}|receipts/[0-9a-f]+\.json", ask)

    def test_read_only_runs_are_not_waiting_for_approval(self):
        """a3-lena/b3-omar/c1-jun P2 (mini-r3): test runs and failed checks pile up as 'waiting for you'; 'Test run::'."""
        for i in range(20):
            self.write(f"proj/test_m{i:02d}.py", f"def test_ok():\n    assert {i} == {i}\n")
        for _ in range(5):
            self.orp("--say", "check proj/ and tell me if the tests pass")
        terminal_inbox(self)
        rc, out = self.orp("inbox")
        self.assertNotIn("::", out)
        self.assertNotRegex(out, r"(?m)^\d+\. Test run", "a read-only test run is not something to approve")


class PacksR3(Scout):
    def test_twin_learns_voice_from_one_line_emails(self):
        """b5-theo P1 (mini-r3): 'Dear families, … Warm regards, Mr. T' on one line -> 'Hi,' and 'Thanks'."""
        for i in range(25):
            self.write(f"notes/sent{i:02d}.txt", f"Dear families, this week we cover unit {i}. Warm regards, Mr. T\n")
        rc, out = self.pack("try", "personal-twin", "notes", "--to", "families", "--message", "What are the math lessons this week?")
        self.assertIn("Dear families", out)
        self.assertIn("Warm regards", out)

    def test_done_by_prefix_really_drops_the_item(self):
        """d1-maria P1 (mini-r3), quiet: '--done "Week 1: Price ea"' prints '1 done… won't plan it again' and plans it."""
        items = [f"Week {i}: task number {i:03d} for the bakery" for i in range(1, 101)]
        self.write("plan.md", "\n".join(f"- [ ] {t}" for t in items) + "\n")
        self.pack("try", "daily-ops", "plan.md", "--date", "2026-12-20")
        done = items[:10]
        args = []
        for t in done:
            args += ["--done", t[:18]]
        rc, out = self.pack("try", "daily-ops", "plan.md", "--date", "2026-12-21", *args)
        with open(os.path.join(self.home, "OpenRappter", "daily-ops", "plan-2026-12-21.md"), encoding="utf-8") as f:
            plan = f.read()
        back = [t for t in done if f"[ ] {t}" in plan]
        self.assertEqual(back, [], f"{len(back)}/10 items marked done by prefix are still planned")


class HatchR3(Scout):
    def test_plan_is_saved_where_people_look(self):
        """d1-maria P1 (mini-r3): PLAN.md lives in ~/.openrappter/synapse/homes/<uuid>/company/; 'Next: open' that path."""
        for pitch in ("A website where customers pre-order birthday cakes and pick a pickup time.",
                      "A pre-order birthday cake website for my neighborhood bakery where customers choose a flavor, size and pickup time."):
            rc, out = self.pack("hatch", pitch)
            saved = " ".join(l for l in out.splitlines() if l.startswith(("Saved to", "Next")))
            self.assertNotIn("synapse/homes", saved, pitch)
            self.assertRegex(saved, r"~/OpenRappter/\S*PLAN\.md", pitch)


class CrossLane(Scout):
    def test_say_reminders_reach_daily_ops(self):
        """d2-kwame P2 (mini-r3) + train-6 contract: front-desk now stores '<X> (due YYYY-MM-DD)'; daily-ops must list
        it on that day (fix-packs read only 'tomorrow: X' / 'to do: X')."""
        import datetime as dt
        chores = [f"chore {i:03d}" for i in range(120)]
        self.write("chores.txt", "\n".join(chores) + "\n")
        asks = ["call my landlord", "book the car inspection", "pay the water bill"]
        for a in asks:
            self.orp("--say", f"Remind me tomorrow to {a}")
        day = (dt.date.today() + dt.timedelta(days=1)).isoformat()
        rc, out = self.pack("try", "daily-ops", "chores.txt", "--date", day)
        missing = [a for a in asks if a not in out]
        self.assertEqual(missing, [], f"reminders saved with --say are missing from the {day} plan")


# ================= panels full-r6 / grok-r6 (train-6 c405a113) =================

class InboxR6(Scout):
    def failing_proj(self):
        for i in range(40):
            self.write(f"proj/test_m{i:02d}.py", f"def test_ok():\n    assert {i} == {i}\n")
        self.write("proj/test_calc.py", "def test_mean():\n    assert 6.0 == 3\n")

    def test_later_really_lands_in_the_inbox(self):
        """b4-rita/c1-jun P1, g6-leo P0 (full/grok-r6), quiet: `--later` prints "inbox": true; `openrappter inbox` empty."""
        self.failing_proj()
        self.pack("try", "dev", "proj", "--later")
        terminal_inbox(self)
        rc, out = self.orp("inbox")
        self.assertNotIn("inbox is empty", out)

    def test_say_leave_it_in_my_inbox_queues_it(self):
        """g4-omar/g6-leo P0 (grok-r6), quiet: --say "...leave the result in my inbox for later" says it's ready to
        approve; inbox empty, "approve it" has nothing."""
        self.failing_proj()
        rc, out = self.orp("--say", "Check why the tests in proj/ fail and leave the result in my inbox for later")
        terminal_inbox(self)
        rc, inbox = self.orp("inbox")
        self.assertNotIn("inbox is empty", inbox)
        self.assertIn("test_mean", inbox + self.orp("--say", "what's ready for me?")[1])


class PacksR6(Scout):
    def test_dev_exit_code_is_nonzero_when_tests_fail(self):
        """c1-jun P1 (full-r6), quiet: Dev Pack says NOT VERIFIED but exits 0, so CI/hooks pass."""
        for i in range(60):
            self.write(f"proj/test_m{i:02d}.py", f"def test_ok():\n    assert {i} == {i}\n")
        self.write("proj/test_calc.py", "def test_mean():\n    assert 6.0 == 3\n")
        rc, out = self.pack("try", "dev", "proj")
        self.assertIn("test_mean", out)
        self.assertNotEqual(rc, 0)

    def test_twin_learns_warm_greetings_and_signoffs(self):
        """a2-marco P0, d4-george P0 (full-r6): 'Hey Jordan!'/'Talk soon - M' and 'My dearest Lily,'/'With all my love,
        Grandpa G' are missed; draft says 'Hi,' / 'Thanks'."""
        for i in range(25):
            self.write(f"notes/letters/{i:02d}.txt", f"My dearest Lily,\n\nI loved hearing about week {i}.\n\nWith all my love,\nGrandpa G\n")
        rc, out = self.pack("try", "personal-twin", "notes", "--to", "Lily", "--message", "Happy birthday, Lily!")
        self.assertIn("My dearest Lily", out)
        self.assertIn("With all my love", out)
        self.assertIn("Grandpa G", out)

    def test_fact_check_catches_direction_and_inequality(self):
        """a3-lena P1, g4-omar P1 (full/grok-r6), quiet: 'rose 6%' VERIFIED against 'fell 6%'; 'churn under 2%' vs '1.6%'
        UNSUPPORTED."""
        lines, claims = [], []
        for i in range(30):
            lines.append(f"Line {i} on-time performance fell {i % 7 + 2}% in 2025.")
            claims.append(f"Line {i} on-time performance rose {i % 7 + 2}% in 2025.")
        for i in range(30):
            lines.append(f"Region {i} monthly churn was {1 + (i % 9) / 10:.1f}%.")
            claims.append(f"Region {i}'s churn is under 2%.")
        self.write("src/report.txt", "\n".join(lines) + "\n")
        self.write("claims.md", "\n".join(claims) + "\n")
        rc, out = self.pack("try", "research", "src", "--claims", "claims.md")
        rose_ok = [l for l in out.splitlines() if l.strip().startswith("VERIFIED") and " rose " in l]
        self.assertEqual(rose_ok[:3], [], f"{len(rose_ok)} 'rose' claims verified against 'fell'")
        under_ok = sum(1 for l in out.splitlines() if l.strip().startswith("VERIFIED") and "under 2%" in l)
        self.assertGreaterEqual(under_ok, 28, f"only {under_ok}/30 'under 2%' claims verified")

    def test_research_reads_code_files(self):
        """e2-viktor P1 (full-r6), quiet: `pack try research proj --ask average` -> 'I read 0 files'."""
        for i in range(50):
            self.write(f"proj/pkg/mod{i:02d}.py", f"def f{i}(x):\n    return x + {i}\n")
        self.write("proj/pkg/stats.py", "def average(xs):\n    return sum(xs) / len(xs)\n")
        rc, out = self.pack("try", "research", "proj", "--ask", "average")
        self.assertNotIn("read 0 files", out)
        self.assertIn("stats.py", out)


class FrontDeskR6(Scout):
    def test_remind_me_on_a_date(self):
        """b1-dev/d2-kwame P1 (full-r6): 'remind me on 2026-12-18 to X' hits sign-in or echoes an old note."""
        for i in range(30):
            self.orp("--say", f"remember: errand {i}")
        rc, out = self.orp("--say", "remind me on 2026-12-18 to email accountant re Q4")
        self.assertNotIn("sign in", out.lower())
        rc, out = self.orp("--say", "what do you remember?")
        self.assertRegex(out, r"email accountant re Q4.*2026-12-18")

    def test_csv_question_answers_the_question(self):
        """g3-rosa P1 (grok-r6), quiet: 'How much did I sell last month?' answers the row count."""
        import datetime as dt
        rows, total = ["date,item,amount"], 0.0
        for d in range(1, 31):
            amt = (d * 7) % 40 + 10.5
            total += amt
            rows.append(f"2026-11-{d:02d},{'cake' if d % 3 else 'bread'},{amt:.2f}")
        for d in range(1, 12):
            rows.append(f"2026-12-{d:02d},cake,99.00")
        self.write("sales.csv", "\n".join(rows) + "\n")
        rc, out = self.orp("--say", "How much did I sell in November 2026 in sales.csv?")
        self.assertNotIn("number of rows", out)
        self.assertIn(f"{total:.2f}", out.replace(",", ""))

    def test_plan_tomorrow_means_tomorrow(self):
        """g5-mia P0 (grok-r6): 'plan tomorrow' makes today's plan and keeps done [x] items."""
        import datetime as dt
        items = [f"- [ ] errand {i:03d}" for i in range(100)] + [f"- [x] finished {i:02d}" for i in range(20)]
        self.write("errands.txt", "\n".join(items) + "\n")
        rc, out = self.orp("--say", "Here are my errands in errands.txt, can you plan tomorrow for me?")
        tomorrow = dt.date.today() + dt.timedelta(days=1)
        self.assertIn(tomorrow.strftime("%A"), out)
        self.assertNotIn("finished 0", out)


class VoiceR6(Scout):
    def test_welcome_steps_in_usage_all_work(self):
        """e3-mei P1 (full-r6): --welcome usage advertises ask/watch; both fail 'That isn't a step I know.' rc=2."""
        rc, usage = self.orp("--welcome", "--help")
        steps = sorted(set(re.findall(r"--welcome (\w+)", usage)))
        self.assertIn("ask", steps, "usage no longer lists the step the panel tried")
        bad = []
        for st in steps:
            rc, out = self.orp("--welcome", st, "A Chrome extension that summarizes long Slack threads")
            if "isn't a step I know" in out:
                bad.append(st)
        self.assertEqual(bad, [], f"advertised but unknown: {bad}")


class HatchR6(Scout):
    def test_offline_template_is_admitted(self):
        """c4-zoe/e2-viktor P1 (full-r6), quiet: offline hatch silently becomes a todo CLI ('completes browsers',
        'tolerances') and marks template claims VERIFIED."""
        for pitch in ("A browser extension that diffs CSS spacing against Figma tokens",
                      "A tolerance stack-up calculator for machined assemblies"):
            rc, out = self.pack("hatch", pitch)
            self.assertNotRegex(out, r"completes (browsers|tolerances|extensions|calculators)", pitch)
            self.assertNotRegex(out, r"(?m)^\s*VERIFIED\s+Adds, lists and completes", pitch)


if __name__ == "__main__":
    unittest.main(verbosity=2)
