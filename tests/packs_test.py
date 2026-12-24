"""Exams for the starter packs (packs/): each agent on its own, then every pack's first run end to end.

Runs with HOME pointed at a scratch folder inside the repo (removed afterwards), so nothing touches a real home.
  python3 tests/packs_test.py
"""
import contextlib
import io
import json
import os
import re
import shutil
import sys
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACKS = os.path.join(REPO, "packs")
SCRATCH = os.path.join(REPO, "tests", ".packs-scratch", str(os.getpid()))  # per run, so two runs at once never wipe each other
sys.path.insert(0, PACKS)
sys.path.insert(0, os.path.join(PACKS, "agents"))

import pack  # noqa: E402
from pack import short  # noqa: E402
import builder_agent, channel_planner_agent, checker_agent, fact_checker_agent, memory_keeper_agent  # noqa: E401,E402
import planner_agent, reminder_agent, researcher_agent, scheduler_agent, strategist_agent  # noqa: E401,E402
import summarizer_agent, triage_agent, voice_agent, founder_agent, prototyper_agent  # noqa: E401,E402
import director_agent, writer_agent, narrator_agent, editor_agent, scrubber_agent  # noqa: E401,E402


def run(agent, **kw):
    return json.loads(agent.perform(**kw))


class Scratch(unittest.TestCase):
    def setUp(self):
        self.dir = os.path.join(SCRATCH, self.id().rsplit(".", 1)[-1])
        shutil.rmtree(self.dir, ignore_errors=True)
        os.makedirs(self.dir)
        self.old_home = os.environ.get("HOME")
        os.environ["HOME"] = self.dir

    def tearDown(self):
        os.environ["HOME"] = self.old_home
        shutil.rmtree(self.dir, ignore_errors=True)

    def write(self, rel, text):
        p = os.path.join(self.dir, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            f.write(text)
        return p


class AgentExams(Scratch):
    def test_checker_never_takes_a_claim(self):
        ws = os.path.join(self.dir, "ws")
        self.write("ws/test_x.py", "import unittest\nclass T(unittest.TestCase):\n    def test_a(self):\n        self.assertEqual(1, 2)\n")
        r = run(checker_agent.CheckerAgent(), workspace=ws, claim="all tests pass")
        self.assertEqual(r["verdict"], "not verified")
        self.assertEqual(r["failing"], ["test_x.T.test_a"])
        self.assertFalse(r["claim_holds"])
        self.write("ws/test_x.py", "import unittest\nclass T(unittest.TestCase):\n    def test_a(self):\n        pass\n")
        self.assertEqual(run(checker_agent.CheckerAgent(), workspace=ws)["verdict"], "verified")

    def test_checker_bad_command_is_not_verified(self):
        r = run(checker_agent.CheckerAgent(), workspace=self.dir, command="no-such-program-xyz")
        self.assertEqual(r["verdict"], "not verified")

    def test_builder_stays_in_its_workspace(self):
        r = run(builder_agent.BuilderAgent(), workspace=os.path.join(self.dir, "ws"), files={"../out.txt": "x"}, home=self.dir)
        self.assertIn("outside the workspace", r["error"])
        self.assertFalse(os.path.exists(os.path.join(self.dir, "out.txt")))
        r = run(builder_agent.BuilderAgent(), action="edit", workspace=self.dir, path="a.txt", find="z", replace="y", home=self.dir) \
            if self.write("a.txt", "zz") else None
        self.assertIn("must occur once", r["error"])

    def test_memory_keeper_imports_markdown_and_json(self):
        self.write("notes/a.md", "# Release\n- Ship on Fridays\n- [x] Tag the build\n\nA long paragraph\nthat wraps.\n")
        self.write("notes/b.json", json.dumps([{"title": "deploy", "text": "Deploys need two approvals"}, "Plain string note"]))
        self.write("notes/skip.py", "print('not a note')")
        mk = memory_keeper_agent.MemoryKeeperAgent()
        r = run(mk, action="import", path=os.path.join(self.dir, "notes"), home=self.dir)
        self.assertEqual((r["imported_files"], r["added_notes"]), (2, 5))
        self.assertEqual(run(mk, action="import", path=os.path.join(self.dir, "notes"), home=self.dir)["added_notes"], 0)
        found = run(mk, action="recall", query="when do we ship", home=self.dir)["found"]
        self.assertEqual(found[0]["text"], "Ship on Fridays")
        self.assertEqual(found[0]["tags"], ["Release"])

    def test_fact_checker_verifies_contradicts_and_flags(self):
        self.write("src/a.md", "Version 1.0 shipped in March 2021.\nThe team has 12 people.\n")
        r = run(fact_checker_agent.FactCheckerAgent(), sources=os.path.join(self.dir, "src"),
                claims=["Version 1.0 shipped in March 2021.", "Version 1.0 shipped in March 2020.", "It runs on the moon."])
        self.assertEqual([x["status"] for x in r["results"]], ["verified", "contradicted", "unsupported"])
        self.assertEqual(r["results"][0]["cite"], "a.md:1")
        self.assertIn("2021, not 2020", r["results"][1]["why"])

    def test_fact_checker_ignores_line_numbers_in_inline_citations(self):
        self.write("src/project-history.md", "# History\n\nThe project started in 2019.\nVersion 1.0 shipped in March 2021.\n")
        r = run(fact_checker_agent.FactCheckerAgent(), sources=os.path.join(self.dir, "src"), claims=[
            "Version 1.0 shipped in March 2021 [project-history.md:4].",
            "Version 1.0 shipped in March 2021 (project-history.md:4-5).",
            "Version 1.0 shipped in March 2020 [project-history.md:4]."])
        self.assertEqual([x["status"] for x in r["results"]], ["verified", "verified", "contradicted"])
        self.assertEqual(r["results"][0]["cite"], "project-history.md:4")
        self.assertIn("2021, not 2020", r["results"][2]["why"])

    def test_summarizer_keeps_only_verified(self):
        r = summarizer_agent.summarize({"results": [{"claim": "A.", "status": "verified", "cite": "x:1"},
                                                    {"claim": "B.", "status": "unsupported", "why": "none"}]})
        top, _, rest = r["markdown"].partition("## Could not verify")
        self.assertIn("A. [x:1]", top)
        self.assertNotIn("B.", top)
        self.assertIn("B.", rest)

    def test_researcher_cites_and_splits(self):
        self.write("s/n.md", "# Notes\nThe bridge opened in 1937 after four years of work.\n")
        r = run(researcher_agent.ResearcherAgent(), question="When did the bridge open?", sources=os.path.join(self.dir, "s"))
        self.assertEqual(r["passages"][0]["cite"], "n.md:2")
        c = run(researcher_agent.ResearcherAgent(), action="claims", draft="# T\nIt opened in 1937. Was it long? It took four years.")
        self.assertEqual(c["claims"], ["It opened in 1937.", "It took four years."])

    def test_triage_buckets_with_reasons(self):
        r = triage_agent.triage("- Server is down\n- Weekly newsletter\n- Pay rent (due 2026-01-01)\n- Can you review my doc?\n- Old idea\n",
                                today="2026-01-02")
        b = {k: [i["text"] for i in v] for k, v in r["buckets"].items()}
        self.assertEqual(b["now"], ["Server is down", "Pay rent"])
        self.assertEqual(r["buckets"]["now"][1]["why"], "due 2026-01-01 (overdue)")
        self.assertEqual((b["today"], b["later"], b["skip"]), (["Can you review my doc?"], ["Old idea"], ["Weekly newsletter"]))

    def test_planner_carries_over_unfinished(self):
        t1 = triage_agent.triage("- A urgent\n- B please\n- C idea\n", today="2026-03-01")
        p = planner_agent.PlannerAgent()
        d1 = run(p, action="plan", date="2026-03-01", triaged=t1, home=self.dir)
        run(p, action="done", date="2026-03-01", items=[d1["plan"][0]["text"]], home=self.dir)
        d2 = run(p, action="plan", date="2026-03-02", triaged=triage_agent.triage("- D asap\n", today="2026-03-02"), home=self.dir)
        self.assertEqual(d2["carried_over"], ["B please", "C idea"])
        self.assertEqual([i["text"] for i in d2["plan"]][:3], ["B please", "C idea", "D asap"])
        self.assertEqual(d2["yesterday"]["done"], ["A urgent"])

    def test_reminder_due_and_overdue(self):
        r = reminder_agent.ReminderAgent()
        run(r, action="add", text="old", due="2026-01-01", home=self.dir)
        run(r, action="add", text="now", due="2026-01-05", home=self.dir)
        run(r, action="add", text="later", due="2026-02-01", home=self.dir)
        d = run(r, action="due", date="2026-01-05", home=self.dir)
        self.assertEqual(([i["text"] for i in d["due_today"]], [i["text"] for i in d["overdue"]]), (["now"], ["old"]))
        self.assertIn("error", run(r, action="add", text="bad", due="soon", home=self.dir))

    def test_voice_drafts_from_notes_and_asks_the_rest(self):
        self.write("n/me.md", "Hey Sam,\n\nThe demo is on Monday at noon.\n\nCheers\n")
        v = voice_agent.VoiceAgent()
        self.assertIn("learn", run(v, action="draft", message="Hi?", home=self.dir)["error"])
        prof = run(v, action="learn", path=os.path.join(self.dir, "n"), home=self.dir)
        self.assertEqual((prof["greeting"], prof["signoff"]), ("Hey Sam", "Cheers"))
        d = run(v, action="draft", message="When is the demo? What is the budget?", to="Kim", home=self.dir)
        self.assertTrue(d["draft"].startswith("Hey Kim,"))
        self.assertIn("The demo is on Monday at noon.", d["draft"])
        self.assertEqual(d["ask_you"], ["What is the budget?"])
        self.assertNotIn("budget", d["draft"].lower())

    def test_strategist_gates_and_markdown_readme(self):
        readme = "# Thing\n\n**A tool that does one thing.**\n\n> [!NOTE]\n> old\n\n- **Fast** start;\n\n## Install\n\n    pip install thing\n"
        r = strategist_agent.plan(readme)
        self.assertEqual(r["project"], {"name": "Thing", "tagline": "A tool that does one thing.", "features": ["Fast start"]})
        status = {g["gate"]: g["status"] for ph in r["phases"] for g in ph["gates"]}
        self.assertEqual(status["install"], "pass")
        self.assertEqual(status["license"], "fail")
        self.assertFalse(r["ready"])

    def test_channel_planner_lists_every_claim_and_fits_titles(self):
        proj = {"name": "Thing", "tagline": "A tool " + "very " * 30 + "long.", "features": ["Does A", "Does B"]}
        r = channel_planner_agent.drafts(proj, ["Used by 9 teams"], ["hn", "x"])
        self.assertLessEqual(len(r["drafts"]["hn"]["title"]), 83)
        self.assertEqual(r["claims"][1:], ["Does A.", "Does B.", "Used by 9 teams."])
        self.assertEqual(channel_planner_agent.drafts({"name": "T", "tagline": "Revolutionary tool"}, [], ["hn"])["drafts"]["hn"]["hype_words"], ["revolutionary"])

    def test_scheduler_holds_posts_with_unverified_claims(self):
        plan = strategist_agent.plan("# T\n\nA tool.\n\n## Install\n\nx\n\n## License\n\nMIT\n")
        dr = channel_planner_agent.drafts(plan["project"], ["Used by 9 teams"], ["hn", "ph"])
        checked = {"results": [{"claim": "A tool.", "status": "verified"}, {"claim": "Used by 9 teams.", "status": "unsupported"}]}
        ros = scheduler_agent.run_of_show(plan, dr, checked, "2026-05-05")
        hn = next(r for r in ros["run_of_show"] if "Show HN" in r["what"])
        self.assertEqual((hn["when"], hn["status"]), ("2026-05-05 +00:00", "hold: 1 unverified claim(s)"))


class CompanyExams(Scratch):
    def test_founder_hatches_and_asks_when_unsure(self):
        f = founder_agent.FounderAgent()
        self.assertIn("hatch", run(f, action="answer", question="Who is it for?", home=self.dir)["error"])
        idea = run(f, action="hatch", pitch="A meal planner for busy parents that builds a shopping list.", home=self.dir)
        self.assertEqual((idea["name"], idea["audience"], idea["promise"], idea["thing"]),
                         ("MealPlanner", "busy parents", "builds a shopping list", "meal"))
        self.assertEqual(run(f, action="answer", question="Who is it for?", home=self.dir)["answer"], "It is for busy parents.")
        self.assertEqual(run(f, action="answer", question="What will it cost?", home=self.dir)["ask_the_founder"], "What will it cost?")
        run(f, action="tell", text="It will cost 4 dollars a month.", home=self.dir)
        self.assertEqual(run(f, action="answer", question="What will it cost per month?", home=self.dir)["answer"], "It will cost 4 dollars a month.")

    def test_prototype_really_runs_and_promises_nothing_unbuilt(self):
        idea = founder_agent.hatch("A plant journal for gardeners that predicts frost.")
        proto = prototyper_agent.build(idea)
        ws = os.path.join(self.dir, "proto")
        run(builder_agent.BuilderAgent(), workspace=ws, files=proto["files"], home=self.dir)
        self.assertEqual(run(checker_agent.CheckerAgent(), workspace=ws)["verdict"], "verified")
        self.assertNotIn("frost", proto["files"]["README.md"])
        self.assertEqual(proto["not_built_yet"], ["predicts frost"])



# Panel-1 friction #5: (pitch, kind, words the output must show, words it must not show).
PITCHES = [
    ("Match parents with vetted local math tutors by budget and schedule.", "marketplace", ["TutorMatch", "math tutors", "parents"], ["Show HN", "todo", "command line"]),
    ("A website where customers pre-order birthday cakes and pick a pickup time.", "physical product", ["birthday cakes", "pickup"], ["Show HN", "WebsiteCustomers", "command line"]),
    ("A tutor finder for parents that matches vetted local math tutors by budget and schedule.", "marketplace", ["TutorMatch", "math tutors"], ["Show HN", "FinderMatch"]),
    ("Connect dog owners with trusted sitters nearby.", "marketplace", ["SitterMatch", "sitters", "dog owners"], ["Show HN", "command line"]),
    ("Saturday piano lessons for adult beginners.", "service", ["PianoLessons", "adult beginners", "double-book"], ["Show HN", "command line"]),
    ("Mobile dog grooming for busy pet owners.", "service", ["DogGrooming", "busy pet owners"], ["Show HN", "command line"]),
    ("We bake gluten-free sourdough bread for cafes in Leeds.", "physical product", ["SourdoughBread", "cafes in Leeds"], ["Show HN", "BakeGluten"]),
    ("Hand-poured soy candles sold at weekend markets.", "physical product", ["SoyCandles", "soy candles"], ["Show HN", "command line"]),
    ("A weekly podcast for new managers about hard conversations.", "content", ["episode", "new managers"], ["Show HN", "command line"]),
    ("A newsletter for indie game developers that rounds up funding deadlines.", "content", ["issue", "indie game developers"], ["Show HN", "command line"]),
    ("A CLI that syncs dotfiles across machines.", "software", ["can't build this offline", "DotfilesCLI"], ["Show HN", "Adds, lists"]),
    ("A browser extension that diffs CSS spacing against Figma tokens", "software", ["can't build this offline"], ["completes browsers", "    VERIFIED "]),
    ("A tolerance stack-up calculator for machined assemblies", "software", ["can't build this offline"], ["completes tolerances", "    VERIFIED "]),
    ("A shared grocery list for roommates that splits the bill automatically.", "software", ["GroceryList", "roommates"], ["SharedGrocery"]),
    ("A meal planner for busy parents that builds a shopping list.", "software", ["MealPlanner", "Show HN"], []),
]


# Real-world pitches, messy and short: none is software, so none may get the app template, Show HN, or a VERIFIED
# line that is not backed by a named test that ran.
MESSY = [
    ("dog walking app?", "service", "DogWalking"),
    ("etsy for pottery", "marketplace", "PotteryMatch"),
    ("uber for lawn mowing", "marketplace", "LawnMatch"),
    ("airbnb for parking spaces", "marketplace", "ParkingSpaceMatch"),
    ("fiverr but for local handymen", "marketplace", "HandymanMatch"),
    ("sell my grandma's hot sauce", "physical product", "HotSauce"),
    ("handmade leather wallets", "physical product", "LeatherWallets"),
    ("custom dog collars, ship nationwide", "physical product", "DogCollars"),
    ("meal prep boxes for gym people", "physical product", "PrepBoxes"),
    ("house cleaning in austin", "service", "HouseCleaning"),
    ("guitar lessons for kids online", "service", "GuitarLessons"),
    ("wedding photography", "service", "WeddingPhotography"),
    ("mobile car detailing service", "service", "CarDetailing"),
    ("I want to start a true crime podcast", "content", "TrueCrimePodcast"),
    ("youtube channel reviewing budget gadgets", "content", "BudgetGadgets"),
    ("a newsletter about local city council votes", "content", "CouncilVotes"),
    ("an ebook on sourdough for beginners", "content", "SourdoughEbook"),
    ("tutors for SAT prep", "service", "PrepTutors"),
    ("babysitter marketplace for night shift nurses", "marketplace", "BabysitterMatch"),
    ("rent out camping gear to neighbors", "marketplace", "CampingGearMatch"),
]

class HatchKinds(Scratch):
    """pack hatch classifies the pitch, keeps its nouns, fits the template to the kind, and never marks an unbuilt
    claim VERIFIED: only claims backed by a test that ran and passed are."""

    def test_kind_and_nouns(self):
        for pitch, kind, _, _ in PITCHES:
            with self.subTest(pitch=pitch):
                self.assertEqual(founder_agent.hatch(pitch).get("kind"), kind)

    def test_hatch_output_fits_the_pitch(self):
        for i, (pitch, kind, good, bad) in enumerate(PITCHES):
            with self.subTest(pitch=pitch):
                root = os.path.join(self.dir, f"r{i}")
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    code = pack.main(["hatch", pitch, "--root", root])
                text = out.getvalue()
                self.assertEqual(code, 0, text)
                for w in good:
                    self.assertIn(w, text)
                for w in bad:
                    self.assertNotIn(w, text)
                if kind != "software":
                    self.assertNotRegex(text, r"(?i)show hn|product hunt|\bCLI\b|todo")
                res = json.load(open(os.path.join(root, "packs", "company.first-run.json")))
                claims = open(os.path.join(root, "homes", res["rooms"]["founder"], "company", "CLAIMS.md")).read()
                rows = [l for l in claims.splitlines() if l.startswith("| ") and not l.startswith("| Claim")]
                idea = founder_agent.hatch(pitch)
                # The promise and what the business is are never VERIFIED, however they are worded.
                for r in rows[:1 + bool(idea["promise"])]:
                    self.assertIn("UNVERIFIED", r)
                # Every VERIFIED row names the executed evidence.
                for r in rows:
                    if "| verified |" in r:
                        self.assertRegex(r, r"\| (test_\w+\.\w+\.test_\w+ \(ran, passed\)|tests\.md:1) \|$")

    def test_messy_real_world_pitches(self):
        for i, (pitch, kind, name) in enumerate(MESSY):
            with self.subTest(pitch=pitch):
                idea = founder_agent.hatch(pitch)
                self.assertEqual((idea["kind"], idea["name"]), (kind, name))
                proto = prototyper_agent.build(idea)
                self.assertNotIn("app.py", proto["files"])
                root = os.path.join(self.dir, f"m{i}")
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    code = pack.main(["hatch", pitch, "--root", root])
                text = out.getvalue()
                self.assertEqual(code, 0, text)
                self.assertNotRegex(text, r"(?i)show hn|product hunt|\bCLI\b|todo|command line|from the command")
                tested = {t["claim"] for t in proto["tested"]} | {"The prototype passes its tests."}
                for line in text.splitlines():
                    if line.strip().startswith("VERIFIED") and not line.endswith("…"):  # "…": the cut-short preview line
                        self.assertIn(line.strip()[len("VERIFIED"):].strip(), tested)
                card = json.load(open(os.path.join(root, "packs", "company.first-run.json")))["card"]
                self.assertRegex(card["sentence"], r"^I turned your idea into " + name)
                self.assertTrue(card["open"].endswith("PLAN.md") and os.path.exists(card["open"]))
                self.assertTrue(card["next"]["label"] and card["next"]["command"] and os.path.exists(card["receipt"]["path"]))

    def test_bakery_details_and_a_plain_folder(self):
        """d1-maria (mini-r3): details in the pitch shape the prototype and plan; the plan is in ~/OpenRappter/company/."""
        pitch = ("A pre-order birthday cake website for my neighborhood bakery where customers choose a cake flavor, "
                 "size, message, and pickup time at our shop.")
        root = os.path.join(self.dir, "bakery")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(pack.main(["hatch", pitch, "--root", root]), 0)
        text = out.getvalue()
        self.assertIn("VERIFIED   Records each order's flavor, size and message", text)
        self.assertNotIn("from home", text)
        name = founder_agent.hatch(pitch)["name"]
        plan = os.path.join(self.dir, "OpenRappter", "company", name, "PLAN.md")
        self.assertTrue(os.path.isfile(plan) and "your shop" in open(plan).read())
        self.assertTrue(os.path.isfile(os.path.join(os.path.dirname(plan), "prototype", "orders.py")))
        readme = open(os.path.join(os.path.dirname(plan), "prototype", "README.md")).read()
        self.assertIn("What exists today is an order list", readme)
        self.assertIn("not a website", readme)
        self.assertIn("- The website itself: lets customers choose", readme)
        card = json.load(open(os.path.join(root, "packs", "company.first-run.json")))["card"]
        self.assertEqual(os.path.realpath(card["open"]), os.path.realpath(plan))

    def test_pitch_workflows_are_built_and_tested(self):
        """c6-mateo / c3-ben (gen-2): the pitch's own workflows become tested functions, not a generic template."""
        spec = self.write("wholesale_spec.md", "# wholesale-ops Pack Spec\nDomain: Specialty coffee B2B wholesale\nCore workflows:\n"
                          "1. Log cafe sample-kit dispatches (cafe name, roast date, tracking ID)\n"
                          "2. Calculate weekly roast batch weights with 18% green-to-roasted moisture loss\n"
                          "3. Flag overdue net-30 wholesale invoices\n")
        cases = [(["hatch", "--import", spec, "Wholesale", "coffee", "roastery", "ops:", "log", "cafe", "sample-kit", "dispatches,",
                   "calculate", "weekly", "roast", "batch", "weights", "with", "18%", "green-to-roasted", "moisture", "loss,",
                   "and", "flag", "overdue", "net-30", "invoices"],
                  ["Logs cafe sample-kit dispatches with cafe name, roast date and tracking ID", "100 in gives 82 out", "(net-30)"]),
                 (["hatch", "An internal vendor invoice tracker that logs vendor name, dollar amount, due date, and approval status, "
                            "and exports overdue invoices to CSV"],
                  ["Logs vendor invoices with vendor name, dollar amount, due date and approval status", "Exports the overdue invoices to CSV"])]
        for i, (argv, lines) in enumerate(cases):
            with self.subTest(i=i):
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    self.assertEqual(pack.main(argv + ["--root", os.path.join(self.dir, f"w{i}")]), 0)
                text = out.getvalue()
                for l in lines:
                    self.assertRegex(text, r"(?m)^\s*VERIFIED\s+.*" + re.escape(l))
                self.assertNotIn("pre-order", text)
                self.assertNotIn("Show HN", text)
                self.assertNotIn("Adds, lists and completes", text)

    def test_hatch_ends_with_its_test_run_and_how_to_run_it(self):
        """c3-ben (train-13): after hatch he never ran the prototype. The output ends with the test result and a command."""
        root = os.path.join(self.dir, "ben")
        with contextlib.redirect_stdout(io.StringIO()):
            pack.main(["hatch", "dog walking app?", "--root", root])  # an earlier idea in the same rooms
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            pack.main(["hatch", "An internal vendor invoice tracker that logs vendor name, dollar amount, due date, and "
                                "approval status, and exports overdue invoices to CSV", "--root", root])
        text = out.getvalue()
        cmd = "cd ~/OpenRappter/company/VendorInvoice/prototype && python3 -m unittest -v"
        self.assertIn("Ran its 3 tests: all pass.", text)
        self.assertIn("Run it yourself: " + cmd, text)
        self.assertEqual(text.strip().splitlines()[-1], "Next: " + cmd)
        rec = os.path.join(self.dir, ".openrappter", "record")
        last = json.loads(open(os.path.join(rec, sorted(os.listdir(rec))[-1])).read().splitlines()[-1])
        self.assertIn(cmd, last["what"])
        import subprocess
        r = subprocess.run(cmd.replace("~", self.dir), shell=True, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("Ran 3 tests", r.stderr)

    def test_rehatch_never_deletes_what_you_edited_or_added(self):
        """Owner rule: clearing the prototype keeps every file the person edited or added (in place or in a named
        backup); only generated files that are still exactly as generated go."""
        root = os.path.join(self.dir, "keep")
        with contextlib.redirect_stdout(io.StringIO()):
            pack.main(["hatch", "An internal vendor invoice tracker that logs vendor name, dollar amount, due date, and "
                                "approval status, and exports overdue invoices to CSV", "--root", root])
        company = os.path.join(self.dir, "OpenRappter", "company", "VendorInvoice")
        proto = os.path.join(company, "prototype")
        with open(os.path.join(proto, "ops.py"), "a") as f:
            f.write("\n# my own change\n")
        with open(os.path.join(proto, "notes.txt"), "w") as f:
            f.write("call the accountant\n")
        rooms = json.load(open(os.path.join(root, "packs", "company.first-run.json")))["rooms"]
        room_proto = os.path.join(root, "homes", rooms["builder"], "prototype")
        with open(os.path.join(room_proto, "mine.md"), "w") as f:
            f.write("room note\n")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            pack.main(["hatch", "An internal vendor invoice tracker app for the ops team", "--root", root])
        text = out.getvalue()

        def kept(folder, name, words):
            import glob
            places = [os.path.join(folder, name)] + glob.glob(folder + ".bak-*/" + name) + \
                glob.glob(os.path.dirname(folder) + ".bak-*/" + os.path.basename(folder) + "/" + name)
            hits = [p for p in places if os.path.isfile(p) and words in open(p).read()]
            self.assertTrue(hits, f"{name} lost")
            return hits[0]
        for name, words in (("ops.py", "# my own change"), ("notes.txt", "call the accountant")):
            where = kept(proto, name, words)
            if os.path.dirname(where) != proto:
                self.assertIn(short(where.split(".bak-")[0]) + ".bak-", text)
        kept(room_proto, "mine.md", "room note")
        self.assertFalse(os.path.exists(os.path.join(proto, "test_ops.py")), "stale generated file left behind")
        self.assertTrue(os.path.isfile(os.path.join(proto, "app.py")))
        # A third hatch with nothing changed removes nothing of the person's and makes no new backup.
        before = sorted(os.listdir(os.path.dirname(company)))
        with contextlib.redirect_stdout(io.StringIO()):
            pack.main(["hatch", "An internal vendor invoice tracker app for the ops team", "--root", root])
        self.assertEqual(sorted(os.listdir(os.path.dirname(company))), before)

    def test_unsafe_names_and_linked_folders_are_refused(self):
        for bad in ("", ".", "..", "../evil", "a/b", "~x", "/abs"):
            with self.assertRaises(ValueError, msg=bad):
                pack.company_dir(bad)
        elsewhere = os.path.join(self.dir, "elsewhere")
        os.makedirs(elsewhere)
        with open(os.path.join(elsewhere, "precious.txt"), "w") as f:
            f.write("keep me\n")
        company = os.path.join(self.dir, "OpenRappter", "company")
        os.makedirs(company)
        os.symlink(elsewhere, os.path.join(company, "VendorInvoice"))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            pack.main(["hatch", "An internal vendor invoice tracker app for the ops team", "--root", os.path.join(self.dir, "lnk")])
        self.assertIn("is a link to somewhere else; I left it alone", out.getvalue())
        self.assertEqual(sorted(os.listdir(elsewhere)), ["precious.txt"])
        self.assertTrue(os.path.islink(os.path.join(company, "VendorInvoice")))
        # An older hatch's folder (no manifest) is moved aside whole, never deleted.
        old = os.path.join(company, "Older")
        os.makedirs(os.path.join(old, "prototype"))
        with open(os.path.join(old, "prototype", "app.py"), "w") as f:
            f.write("edited\n")
        b = pack.safe_reset(old, company)
        self.assertFalse(os.path.exists(old))
        self.assertEqual(open(os.path.join(b, "prototype", "app.py")).read(), "edited\n")

    def test_card_next_label_matches_its_next_step(self):
        """One next action: the label says what the command does (never 'Run the prototype' next to 'open PLAN.md')."""
        import types
        for pitch, run in (("dog walking app?", True), ("A browser extension that diffs CSS spacing against Figma tokens", False)):
            p = pack.Pack(os.path.join(self.dir, "lbl" + str(run)), "company")
            p.install()
            with contextlib.redirect_stdout(io.StringIO()):
                _, _, d = pack.first_company(p, types.SimpleNamespace(pitch=pitch, date=None))
            self.assertEqual(d["next"].startswith("cd "), run, d["next"])
            self.assertEqual(d["next_label"] == "Run the prototype yourself", run, d["next_label"])
        # The copy to ~/OpenRappter fails (a linked folder): the card falls back to the room's plan, labelled as such.
        company = os.path.join(self.dir, "OpenRappter", "company")
        os.makedirs(company, exist_ok=True)
        os.makedirs(os.path.join(self.dir, "elsewhere2"))
        shutil.rmtree(os.path.join(company, "BrowserExtension"))
        os.symlink(os.path.join(self.dir, "elsewhere2"), os.path.join(company, "BrowserExtension"))
        p = pack.Pack(os.path.join(self.dir, "lblx"), "company")
        p.install()
        with contextlib.redirect_stdout(io.StringIO()):
            _, _, d = pack.first_company(p, types.SimpleNamespace(pitch="A browser extension that diffs CSS spacing against Figma tokens", date=None))
        self.assertNotEqual(d["next_label"], "Run the prototype yourself")

    def test_steps_printed_before_a_crash_are_kept(self):
        """If hatch fails part way, the steps it already printed still reach the screen before the error."""
        import types
        real = pack._first_company

        def boom(p, a):
            print("    Founder: step one done")
            raise RuntimeError("boom")
        out = io.StringIO()
        pack._first_company = boom
        try:
            with contextlib.redirect_stdout(out), self.assertRaises(RuntimeError):
                pack.first_company(None, types.SimpleNamespace(pitch="x", date=None))
        finally:
            pack._first_company = real
        self.assertIn("Founder: step one done", out.getvalue())

    def test_a_backup_cut_short_is_named(self):
        """If moving the person's files aside fails part way, the message names the backup holding what was moved."""
        root = os.path.join(self.dir, "half")
        with contextlib.redirect_stdout(io.StringIO()):
            pack.main(["hatch", "An internal vendor invoice tracker app for the ops team", "--root", root])
        proto = os.path.join(self.dir, "OpenRappter", "company", "VendorInvoice", "prototype")
        for n in ("a.txt", "b.txt"):
            with open(os.path.join(proto, n), "w") as f:
                f.write(n)
        real, calls = os.rename, []

        def flaky(src, dst):
            calls.append(src)
            if len(calls) == 2:
                raise OSError("disk full")
            return real(src, dst)
        out = io.StringIO()
        pack.os.rename = flaky
        try:
            with contextlib.redirect_stdout(out):
                pack.main(["hatch", "An internal vendor invoice tracker app for the ops team", "--root", root])
        finally:
            pack.os.rename = real
        text = out.getvalue()
        self.assertNotIn("untouched", text)
        backups = [d for d in os.listdir(os.path.dirname(os.path.dirname(proto))) if ".bak-" in d]
        self.assertTrue(backups)
        self.assertIn(short(os.path.join(os.path.dirname(os.path.dirname(proto)), backups[0])), text)
        for n in ("a.txt", "b.txt"):  # each is either still in place or in the named backup
            self.assertTrue(os.path.exists(os.path.join(proto, n)) or
                            os.path.exists(os.path.join(os.path.dirname(os.path.dirname(proto)), backups[0], "prototype", n)), n)

    def test_what_hatch_wrote_is_shown_first(self):
        """d5-fatima / c3-ben: stdout was cut before any UNVERIFIED line, and nobody looked in the prototype folder.
        The first 25 lines show every claim's verdict, the plan's first steps and the prototype's files."""
        for i, pitch in enumerate(("Match parents with vetted local math tutors by budget and schedule.",
                                   "An internal vendor invoice tracker that logs vendor name, dollar amount, due date, and "
                                   "approval status, and exports overdue invoices to CSV")):
            with self.subTest(pitch=pitch):
                root = os.path.join(self.dir, f"pv{i}")
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    pack.main(["hatch", pitch, "--root", root])
                top = "\n".join(out.getvalue().splitlines()[:25])
                res = json.load(open(os.path.join(root, "packs", "company.first-run.json")))
                name = res["card"]["title"]
                folder = os.path.join(self.dir, "OpenRappter", "company", name)
                rows = [l for l in open(os.path.join(folder, "CLAIMS.md")).read().splitlines()
                        if l.startswith("| ") and not l.startswith("| Claim")]
                self.assertTrue(rows)
                for r in rows[:6]:
                    claim, status = [c.strip() for c in r.strip("|").split("|")[:2]]
                    verdict = "VERIFIED" if status == "verified" else r"(UNVERIFIED|NOT BUILT YET)"
                    self.assertRegex(top, verdict + r"\s+" + re.escape(claim[:40]))
                for line in [l for l in open(os.path.join(folder, "PLAN.md")).read().splitlines() if l.startswith("- ")][:3]:
                    self.assertIn(line[2:40], top)
                for f in os.listdir(os.path.join(folder, "prototype")):
                    if not f.startswith("."):
                        self.assertIn(f, top)
                self.assertIn("~/OpenRappter/company/" + name + "/CLAIMS.md", top)
                self.assertNotIn(self.dir, top)
                self.assertNotIn("{", top)

    def test_names_read_like_names(self):
        for bad in ("MowingProMatch", "TutorServiceMatch", "ItemMatch", "CouncilVotesNewsletterWeekly", "PodcastPodcast", "Egg"):
            self.assertTrue(founder_agent.name_problems(bad), bad)
        for pitch in [x[0] for x in PITCHES] + [x[0] for x in MESSY]:
            with self.subTest(pitch=pitch):
                name = founder_agent.hatch(pitch)["name"]
                self.assertEqual(founder_agent.name_problems(name), [], name)
        for pitch, name in (("uber for lawn mowing", "LawnMatch"), ("airbnb for parking spaces", "ParkingSpaceMatch"),
                            ("A weekly podcast for new managers about hard conversations.", "HardConversations")):
            self.assertEqual(founder_agent.hatch(pitch)["name"], name)

    def test_pack_name_and_tasks_are_not_hatched(self):
        for words, hint in (("daily-ops", "pack try daily-ops"), ("research", "pack try research"),
                            ("Check the python project in proj and find any failing tests", "pack try dev")):
            with self.subTest(words=words):
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    pack.main(["hatch", words, "--root", os.path.join(self.dir, words[:8])])
                self.assertNotIn("Hatch 🥚", out.getvalue())
                self.assertIn(hint, out.getvalue())

    def test_unbuilt_promise_is_unverified_whatever_the_phrasing(self):
        for pitch in ("TutorMatch: we match parents with vetted local math tutors by budget and schedule.",
                      "Parents get matched with vetted math tutors by budget.",
                      "A tutoring marketplace that matches parents and vetted tutors."):
            with self.subTest(pitch=pitch):
                root = os.path.join(self.dir, "p" + str(abs(hash(pitch)) % 1000))
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    pack.main(["hatch", pitch, "--root", root])
                self.assertNotRegex(out.getvalue(), r"(?m)^\s*VERIFIED\s+.*(?i:match|vetted|budget|tutoring)")


class ContentExams(Scratch):
    def test_scrubber_removes_private_data_and_labels(self):
        secret = "ghp_" + "a" * 36
        script = {"cast": ["Ann Example"], "lines": [{"who": "Ann Example", "text":
                  f"token {secret}, mail ann@example.com, file /Users/ann/x, room 12345678-1234-1234-1234-123456789abc, Project Bluebird"}]}
        r = scrubber_agent.scrub(script, extra=("Bluebird", "Ann Example"))
        text = r["script"]["lines"][0]["text"]
        for bad in (secret, "ann@example.com", "/Users/ann", "12345678-1234", "Bluebird"):
            self.assertNotIn(bad, text)
        self.assertEqual(r["script"]["lines"][0]["who"], "[removed]")
        self.assertEqual(r["script"]["label"], "AI-generated")
        leak = self.write("out/a.srt", "AI-generated\nkey " + secret)
        unlabeled = self.write("out/b.srt", "fine text")
        bad = scrubber_agent.scan([leak, unlabeled])
        self.assertFalse(bad["ok"])
        self.assertEqual([p["file"] for p in bad["problems"]], ["a.srt", "b.srt"])

    def test_scrubber_scrubs_every_exported_field_including_the_title(self):
        script = {"title": "My Bluebird run, mail ann@example.com", "cast": ["N"], "beats": [{"what": "Bluebird"}],
                  "lines": [{"who": "N", "text": "hello", "beat": "Bluebird"}]}
        r = scrubber_agent.scrub(script, extra=("Bluebird",))
        self.assertNotIn("Bluebird", json.dumps(r["script"]))
        self.assertNotIn("ann@example.com", r["script"]["title"])
        timed = narrator_agent.cast(r["script"], available=["V1"])
        ed = editor_agent.edit(timed, os.path.join(self.dir, "ex2"), title=r["script"]["title"])
        self.assertTrue(scrubber_agent.scan(ed["files"], extra=("Bluebird",))["ok"])

    def test_director_finds_the_catch(self):
        root = os.path.join(self.dir, "root")
        for g, title, said in (("g1", "Builder", ["wrote it"]), ("g2", "Checker", ["re-ran: not verified", "re-ran: verified"])):
            self.write(f"root/homes/{g}/soul.md", f"# {title} (Some Pack)\n")
            self.write(f"root/synapse/books/{g}.json", json.dumps([{"ts": f"2026-01-01T00:00:0{i}Z", "type": "said", "data": {"said": s}} for i, s in enumerate(said, 1 if g == "g2" else 0)]))
        self.write("root/synapse/synapse.log", json.dumps({"t": 1, "event": "caught_its_own_bug", "home": "g2"}) + "\nnot json\n")
        b = director_agent.beats(root)
        self.assertTrue(b["has_drama"])
        self.assertEqual([(x["kind"], x["who"]) for x in b["beats"]],
                         [("handoff", "Builder"), ("clash", "Checker"), ("catch", "Checker"), ("resolve", "Checker")])

    def test_cuts_fit_and_export_only(self):
        lines = [{"who": "N", "text": "open " * 10}] + [{"who": "A", "text": "word " * 20, "beat": "handoff"}] * 20 + \
                [{"who": "C", "text": "not verified", "beat": "clash"}, {"who": "N", "text": "close"}]
        timed = narrator_agent.cast({"cast": ["N", "A", "C"], "lines": lines}, available=["V1", "V2"])
        self.assertEqual(len({(v["system"], v["pitch"]) for v in timed["voices"].values()}), 3)
        r = editor_agent.edit(timed, os.path.join(self.dir, "ex"))
        self.assertLessEqual(r["cuts"]["vertical"]["seconds"], 30)
        self.assertGreater(r["cuts"]["horizontal"]["seconds"], 30)
        self.assertFalse(r["uploaded"])
        vtt = open(os.path.join(self.dir, "ex", "clip-vertical.vtt")).read()
        self.assertTrue(vtt.startswith("WEBVTT"))
        self.assertIn("C: not verified", vtt)
        self.assertIn("close", vtt)
        self.assertTrue(scrubber_agent.scan(r["files"])["ok"])


class FirstRuns(Scratch):
    def first_run(self, pid, *extra):
        root = os.path.join(self.dir, ".openrappter", "synapse")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = pack.main(["try", pid, "--date", "2026-12-14", *extra])
        with open(os.path.join(root, "packs", pid + ".first-run.json"), encoding="utf-8") as f:
            res = json.load(f)
        return code, res, root, out.getvalue()

    def check_layout(self, pid, res, root):
        m = pack.manifest(pid)
        self.assertEqual(len(m["first_run"]["steps"]), 3)
        self.assertTrue(2 <= len(m["rooms"]) <= (5 if pid in ("company", "content") else 4))
        log = [json.loads(l) for l in open(os.path.join(root, "synapse", "synapse.log"), encoding="utf-8")]
        for room in m["rooms"]:
            guid = res["rooms"][room["role"]]
            h = os.path.join(root, "homes", guid)
            self.assertEqual(json.load(open(os.path.join(h, "card.json")))["name"], guid)
            self.assertTrue(open(os.path.join(h, "soul.md")).readline().startswith("# " + room["title"]))
            self.assertEqual(sorted(os.listdir(os.path.join(h, "agents"))), sorted(room["agents"]))
            self.assertTrue(any(e["event"] == "chat" and e.get("home") == guid for e in log), room["role"])
            self.assertTrue(os.path.exists(os.path.join(root, "synapse", "books", guid + ".json")))
        self.assertTrue(res["wow"])
        self.assertLess(res["time_to_wow_s"], res["budget_s"])
        self.assertLessEqual(res["time_to_wow_s"], res["total_s"])

    def test_every_pack_reaches_its_wow(self):
        for pid in pack.PACKS:
            with self.subTest(pid):
                code, res, root, _ = self.first_run(pid)
                self.assertEqual(code, 0)
                self.check_layout(pid, res, root)

    def test_clip_with_no_earlier_run_films_the_dev_pack(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = pack.main(["clip"])
        self.assertEqual(code, 0)
        res = json.load(open(os.path.join(self.dir, ".openrappter", "synapse", "packs", "content.first-run.json")))
        self.assertEqual(res["detail"]["source"], "dev")
        self.assertIn("not verified", open(os.path.join(res["detail"]["export"], "clip-vertical.srt")).read())

    def test_install_twice_keeps_the_same_rooms(self):
        _, a, _, _ = self.first_run("dev")
        _, b, _, _ = self.first_run("dev")
        self.assertEqual(a["rooms"], b["rooms"])

    def test_import_existing_notes(self):
        notes = self.write("mynotes/conventions.md", "# Conventions\n- Always run the linter before pushing\n")
        self.write("mynotes/secret.bin", "binary")
        _, res, root, out = self.first_run("dev", "--import", os.path.dirname(notes))
        mem = os.path.join(root, "homes", res["rooms"]["memory"])
        self.assertEqual(os.listdir(os.path.join(mem, "notes")), ["conventions.md"])
        texts = [n["text"] for n in json.load(open(os.path.join(mem, "memory", "pack_notes.json")))]
        self.assertIn("Always run the linter before pushing", texts)

    def test_hatch_a_company_from_one_sentence(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = pack.main(["hatch", "A tool library for neighbors that tracks who borrowed what."])
        self.assertEqual(code, 0)
        root = os.path.join(self.dir, ".openrappter", "synapse")
        res = json.load(open(os.path.join(root, "packs", "company.first-run.json")))
        claims = open(os.path.join(root, "homes", res["rooms"]["founder"], "company", "CLAIMS.md")).read()
        self.assertIn("| ToolLibrary tracks who borrowed what. | UNVERIFIED (unsupported)", claims)
        self.assertIn("| The prototype passes its tests. | verified | tests.md:1 |", claims)

    def test_launch_with_your_own_readme(self):
        readme = self.write("proj/README.md", "# Widget\n\nWidget turns CSV files into charts.\n\n- Reads CSV files\n")
        claims = self.write("proj/claims.md", "- Widget renders 1,000 charts per second\n")
        code, res, _, out = self.first_run("launch", "--readme", readme, "--claims", claims)
        self.assertEqual(code, 0)
        self.assertEqual({k: res["detail"][k] for k in ("verified", "contradicted", "unsupported")}, {"verified": 0, "contradicted": 0, "unsupported": 3})  # the README's own lines are never checked against the README
        self.assertIn("Show HN: Widget - Widget turns CSV files into charts", out)


if __name__ == "__main__":
    try:
        unittest.main()
    finally:
        shutil.rmtree(SCRATCH, ignore_errors=True)
        try:
            os.rmdir(os.path.dirname(SCRATCH))
        except OSError:
            pass
