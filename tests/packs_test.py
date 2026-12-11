"""Exams for the starter packs (packs/): each agent on its own, then every pack's first run end to end.

Runs with HOME pointed at a scratch folder inside the repo (removed afterwards), so nothing touches a real home.
  python3 tests/packs_test.py
"""
import contextlib
import io
import json
import os
import shutil
import sys
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACKS = os.path.join(REPO, "packs")
SCRATCH = os.path.join(REPO, "tests", ".packs-scratch")
sys.path.insert(0, PACKS)
sys.path.insert(0, os.path.join(PACKS, "agents"))

import pack  # noqa: E402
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
        self.assertEqual(res["detail"], {"verified": 2, "contradicted": 0, "unsupported": 1})
        self.assertIn("Show HN: Widget - Widget turns CSV files into charts", out)


if __name__ == "__main__":
    try:
        unittest.main()
    finally:
        shutil.rmtree(SCRATCH, ignore_errors=True)
