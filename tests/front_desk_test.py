"""The front desk, as the Grok Bot segment uses it: text one task in plain words, leave, come back to finished work.

Each request is checked for the right pack, that the person's own file was used (its fingerprint is in the receipt),
plain output (no JSON, no tracebacks, no flags) and a receipt on disk. HOME points at a scratch folder in the repo.
  python3 tests/front_desk_test.py
Set OPENRAPPTER_TEST_BIN to a built `openrappter` to send the requests through the app's own front door.
"""
import datetime
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACKS = os.path.join(REPO, "packs")
SCRATCH = os.path.join(REPO, "tests", ".front-desk-scratch")
BIN = os.environ.get("OPENRAPPTER_TEST_BIN")

TODO = "- [ ] Call the plumber about the leak asap\n- [ ] Pay the zebra-insurance bill (due 2026-12-20)\n- [ ] Weekly newsletter\n" \
       "- [ ] Send Lee the quarterly slides please\n- [ ] Book the dentist\n"
INBOX = json.dumps([{"from": "ops", "subject": "Payroll server down - blocked", "body": "asap"},
                    {"from": "promo", "subject": "Big sale", "body": "unsubscribe"},
                    {"from": "Mia", "subject": "Approve the kayak-trip budget", "body": "Can you approve?"}])
DRAFT = "# Note\n\nThe bakery opened in 2015 on Elm Street.\nIt sells 400 loaves a day.\nThe owner won a national award.\n"
SOURCE = "# Bakery facts\n\nThe bakery opened in 2015 on Elm Street after a long renovation.\nIt sells about 300 loaves a day on weekdays.\n"
NOTE = "Hi there,\nI'm free on Saturdays and I prefer email to calls.\nCheers,\nRiley\n"
MESSAGE = "From: Jordan\nHey, are you free on Saturday? Do you prefer email or calls? What's your budget?\n"
SALES = "id,customer,amount\n1,a,10.50\n2,b,20.25\n3,c,4.00\n"
PRODUCTS = "sku,name,price\nA,pen,2\nB,pad,4\nC,ink,6\n"
CONTACTS = "name,email\nAl,a@x\nBo,b@x\nCy,c@x\nDi,d@x\n"
CALC_OK = {"calc.py": "def add(a, b):\n    return a + b\n", "test_calc.py":
           "import unittest\nfrom calc import add\n\nclass T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(2, 2), 4)\n"}
CALC_BAD = {"calc.py": "def add(a, b):\n    return a - b\n", "test_calc.py": CALC_OK["test_calc.py"]}
README = "# Tidepool\n\nTidepool syncs your tide tables offline.\n\n## Install\n\npip install tidepool\n\n## Usage\n\ntidepool today\n"


def sha(path):
    h = hashlib.sha256()
    if os.path.isdir(path):
        for d, _, ns in sorted(os.walk(path)):
            for n in sorted(ns):
                h.update(n.encode())
                with open(os.path.join(d, n), "rb") as f:
                    h.update(f.read())
    else:
        with open(path, "rb") as f:
            h.update(f.read())
    return h.hexdigest()


class FrontDesk(unittest.TestCase):
    def setUp(self):
        self.dir = os.path.join(SCRATCH, self.id().rsplit(".", 1)[-1])
        shutil.rmtree(self.dir, ignore_errors=True)
        self.home, self.cwd = os.path.join(self.dir, "home"), os.path.join(self.dir, "work")
        os.makedirs(self.home)
        os.makedirs(self.cwd)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("OPENRAPPTER_ROUTER")}
        self.env["HOME"] = self.home
        # A target/ build has no app bundle around it: point it at this repo's packs (an .app finds its own).
        if BIN and ".app/Contents/" not in BIN:
            self.env.setdefault("OPENRAPPTER_PACKS", PACKS)

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def put(self, rel, text):
        p = os.path.join(self.cwd, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            f.write(text)
        return p

    def ask(self, *words):
        cmd = [BIN] if BIN else [sys.executable, os.path.join(PACKS, "front_desk.py")]
        p = subprocess.run(cmd + list(words), cwd=self.cwd, env=self.env, capture_output=True, text=True, timeout=180)
        return p.returncode, p.stdout, p.stderr

    def receipts(self):
        out = []
        for f in glob.glob(os.path.join(self.home, ".openrappter", "receipts", "*.json")):
            with open(f, encoding="utf-8") as fh:
                out.append(json.load(fh))
        return out

    def check(self, request, pack, files, must_say=()):
        code, out, err = self.ask(request)
        self.assertEqual(code, 0, out + err)
        self.assertNotRegex(out, r"[{}]|Traceback|--\w|\bpack\.py\b|\b[0-9a-f]{8}-[0-9a-f]{4}-", "output is not plain:\n" + out)
        self.assertTrue(out.strip().splitlines()[0][:1].isupper(), out)
        for s in must_say:
            self.assertIn(s, out)
        m = re.search(r"^Saved to: (~/\S+/results/([0-9a-f]{12})\.md)$", out, re.M)
        self.assertTrue(m, "no 'Saved to' line:\n" + out)
        self.assertTrue(os.path.isfile(m[1].replace("~", self.home, 1)))
        self.assertIn("how do you know", out)
        self.assertNotRegex(out, r"sha256|Proof:")
        rec = next(r for r in self.receipts() if r["id"] == m[2])
        self.assertEqual(rec["pack"], pack)
        self.assertEqual(rec["routed_by"], "rules")
        self.assertTrue(rec["steps"], "nothing ran")
        got = {f["path"]: f["sha256"] for f in rec["files"]}
        for f in files:
            self.assertEqual(got.get(os.path.realpath(f), got.get(f)), sha(f), f"{f} not used: {got}")
        return out, rec

    # Daily Ops
    def test_plan_my_week_from_todo(self):
        f = self.put("todo.md", TODO)
        out, _ = self.check("plan my week from todo.md", "daily-ops", [f], ["zebra-insurance", "plumber"])
        self.assertNotIn("Weekly newsletter", out.split("I left out")[0])

    def test_what_to_do_today_from_tasks_txt(self):
        f = self.put("tasks.txt", TODO)
        self.check("what should I do today? my tasks are in tasks.txt", "daily-ops", [f], ["plumber"])

    def test_urgent_in_inbox_json(self):
        f = self.put("inbox.json", INBOX)
        self.check("go through inbox.json and triage it", "daily-ops", [f], ["Payroll server down"])

    def test_prioritize_errands(self):
        f = self.put("errands.md", TODO)
        self.check("prioritize my errands in errands.md", "daily-ops", [f], ["dentist"])

    # Research
    def test_fact_check_against_sources(self):
        d, s = self.put("draft.md", DRAFT), self.put("sources/bakery.md", SOURCE)
        out, _ = self.check("fact-check draft.md against sources/", "research", [d, os.path.dirname(s)], ["2015"])
        self.assertIn("verified", out)

    def test_is_it_true_using_notes(self):
        d, s = self.put("blog-post.md", DRAFT), self.put("notes/bakery.md", SOURCE)
        self.check("is everything in blog-post.md true? use my notes/ folder", "research", [d, os.path.dirname(s)], ["400 loaves"])

    def test_verify_claims_in_memo(self):
        d, s = self.put("memo.txt", DRAFT), self.put("evidence/bakery.txt", SOURCE)
        self.check("verify the claims in memo.txt using evidence/", "research", [d, os.path.dirname(s)])

    # Personal Twin
    def test_reply_in_my_voice(self):
        m, n = self.put("message.txt", MESSAGE), self.put("notes/me.md", NOTE)
        out, _ = self.check("draft a reply to message.txt in my voice, my notes are in notes/", "personal-twin",
                            [m, os.path.dirname(n)], ["approve"])
        self.assertIn("budget", out.lower())

    def test_write_back_to_email(self):
        m = self.put("landlord-email.txt", MESSAGE)
        self.check("write back to landlord-email.txt", "personal-twin", [m], ["landlord-email.txt"])

    # Data
    def test_total_in_sales_csv(self):
        f = self.put("sales.csv", SALES)
        self.check("what's the total amount in sales.csv", "data", [f], ["34.75"])

    def test_average_price(self):
        f = self.put("products.csv", PRODUCTS)
        self.check("average price in products.csv?", "data", [f], ["4"])

    def test_how_many_rows(self):
        f = self.put("contacts.csv", CONTACTS)
        self.check("how many people are in contacts.csv", "data", [f], [" 4 "])

    # Dev
    def test_run_my_tests_passing(self):
        for k, v in CALC_OK.items():
            self.put("myapp/" + k, v)
        self.check("run the tests in myapp/ and tell me if it works", "dev", [os.path.join(self.cwd, "myapp")], ["they pass"])

    def test_does_my_code_work_failing(self):
        for k, v in CALC_BAD.items():
            self.put("calc/" + k, v)
        self.check("does my code in ./calc/ work? run the tests", "dev", [os.path.join(self.cwd, "calc")], ["NOT pass"])

    # Launch and Company
    def test_launch_plan_from_readme(self):
        f = self.put("README.md", README)
        self.check("make a launch plan from README.md", "launch", [f], ["README.md"])

    def test_turn_idea_into_startup(self):
        code, out, err = self.ask("turn my idea into a startup: a dog-walking app for busy nurses")
        self.assertEqual(code, 0, out + err)
        rec = self.receipts()[0]
        self.assertEqual(rec["pack"], "company")
        self.assertIn(rec["id"] + ".md", out)

    # Leave and come back
    def test_later_lands_in_inbox_with_receipt(self):
        f = self.put("todo.md", TODO)
        code, out, err = self.ask("later", "plan my week from todo.md")
        self.assertEqual(code, 0, out + err)
        self.assertIn("background", out)
        self.assertNotRegex(out, r"[{}]|Traceback")
        jid = re.search(r"job ([0-9a-f]{10})", out)[1]
        day = os.path.join(self.home, ".openrappter", "record")
        deadline, events = time.time() + 60, []
        while time.time() < deadline and not events:
            time.sleep(0.3)
            for p in glob.glob(os.path.join(day, "*.jsonl")):
                events += [json.loads(l) for l in open(p, encoding="utf-8") if "/results/" in l]
        self.assertTrue(events, "nothing reached the inbox")
        ev = events[-1]
        self.assertIn("zebra-insurance", open(os.path.join(self.home, ".openrappter", "later", jid + ".txt")).read())
        rec = self.receipts()[0]
        self.assertEqual(rec["pack"], "daily-ops")
        self.assertEqual(ev["kind"], "plan")
        self.assertTrue(ev["refs"][0].endswith(rec["id"] + ".md"))
        self.assertIn(os.path.realpath(f), [os.path.realpath(r) for r in ev["refs"]])

    # Leave, come back, approve: the draft waits in fix-voice's inbox and approving it clears it
    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_later_draft_waits_in_inbox_then_approve(self):
        if '"items"' not in subprocess.run([BIN, "inbox", "--json"], env=self.env, capture_output=True, text=True, timeout=60).stdout:
            self.skipTest("this build has no inbox yet")
        self.put("message.txt", MESSAGE)
        self.put("notes/me.md", NOTE)
        code, out, _ = self.ask("later", "draft a reply to message.txt in my voice, my notes are in notes/")
        self.assertEqual(code, 0, out)
        items, deadline = [], time.time() + 60
        while time.time() < deadline and not items:
            time.sleep(0.5)
            items = json.loads(subprocess.run([BIN, "inbox", "--json"], env=self.env, capture_output=True, text=True).stdout)["items"]
        self.assertEqual(len(items), 1, items)
        it = items[0]
        self.assertIn("Reply draft", it["title"])
        self.assertIn("budget", (it["draft"] or "").lower())
        self.assertNotRegex(it["title"] + it["preview"], r"(?i)personal-twin|\bpack\b")
        a = json.loads(subprocess.run([BIN, "inbox", "approve", str(it["n"]), "--json"], env=self.env, capture_output=True, text=True).stdout)
        self.assertTrue(a["ok"], a)
        self.assertEqual(json.loads(subprocess.run([BIN, "inbox", "--json"], env=self.env, capture_output=True, text=True).stdout)["items"], [])

    # More of how Grok Bot users text it: no file named, so the one file here that fits is used, or one question asked
    def asks_one_question(self, request):
        code, out, err = self.ask(request)
        self.assertNotEqual(code, 0, out)
        self.assertEqual(out.count("?"), 1, "not exactly one question:\n" + out)
        self.assertNotRegex(out, r"[{}]|Traceback|--\w")
        self.assertEqual(self.receipts(), [], "it ran something instead of asking")
        return out

    def test_handle_my_inbox_notes(self):
        f = self.put("inbox.md", TODO)
        self.check("handle my inbox notes", "daily-ops", [f], ["plumber"])

    def test_whats_on_my_plate(self):
        f = self.put("todo.md", TODO)
        self.check("what's on my plate", "daily-ops", [f], ["zebra-insurance"])

    def test_whats_on_my_plate_two_lists_asks_which(self):
        self.put("todo.md", TODO)
        self.put("tasks.txt", TODO)
        out = self.asks_one_question("what's on my plate")
        self.assertIn("todo.md", out)
        self.assertIn("tasks.txt", out)

    def test_draft_a_reply_to_sam(self):
        self.put("notes.md", "nothing about sam here\n")
        f = self.put("from-sam.txt", MESSAGE.replace("Jordan", "Sam"))
        self.check("draft a reply to Sam", "personal-twin", [f], ["approve"])

    def test_draft_a_reply_to_sam_with_no_message_asks(self):
        out = self.asks_one_question("draft a reply to Sam")
        self.assertIn("sam.txt", out)

    def test_sort_out_my_week(self):
        f = self.put("errands.md", TODO)
        self.check("sort out my week", "daily-ops", [f], ["dentist"])

    def test_spend_in_expenses(self):
        f = self.put("expenses.csv", "date,what,amount\n1,coffee,3.50\n2,lunch,12.00\n")
        self.check("crunch the numbers in expenses.csv, what did I spend in total", "data", [f], ["15.5"])

    def test_how_much_total_with_one_csv_here(self):
        f = self.put("sales.csv", SALES)
        self.check("how much did we sell in total?", "data", [f], ["34.75"])

    def test_double_check_essay_against_sources_folder(self):
        d, s = self.put("essay.md", DRAFT), self.put("sources/bakery.md", SOURCE)
        self.check("double-check my essay.md against the sources folder", "research", [d, os.path.dirname(s)], ["2015"])

    def test_are_my_tests_passing(self):
        for k, v in CALC_OK.items():
            self.put("api/" + k, v)
        self.check("are my tests passing in api/", "dev", [os.path.join(self.cwd, "api")], ["they pass"])

    def test_emails_that_need_me(self):
        f = self.put("emails.json", INBOX)
        self.check("go through my emails in emails.json and tell me what needs me", "daily-ops", [f], ["Payroll"])

    def test_catch_me_up_with_nothing_here_asks(self):
        self.asks_one_question("catch me up on my to-dos")

    def test_can_you_look_at_this_asks(self):
        out = self.asks_one_question("can you look at this")
        self.assertIn("What should I work on", out)

    # First start from a terminal: one line of greeting, one question, no help dump; what's typed is run
    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_first_start_greets_and_runs_the_answer(self):
        import pty
        import select
        f = self.put("todo.md", TODO)

        def session(typed):
            pid, fd = pty.fork()
            if pid == 0:
                os.chdir(self.cwd)
                os.execve(BIN, [BIN], self.env)
            out, sent, deadline = b"", False, time.time() + 60
            while time.time() < deadline:
                r, _, _ = select.select([fd], [], [], 0.5)
                if r:
                    try:
                        chunk = os.read(fd, 4096)
                    except OSError:
                        break
                    if not chunk:
                        break
                    out += chunk
                if not sent and b"> " in out:
                    os.write(fd, typed.encode() + b"\n")
                    sent = True
            os.waitpid(pid, 0)
            return out.decode(errors="replace").replace("\r", "")

        out = session("plan my week from todo.md")
        first = out.strip().splitlines()[0]
        self.assertEqual(first, "Hi, I'm OpenRappter. What should I work on? Point me at a file or folder.")
        self.assertNotIn("--find", out, "help dump")
        self.assertIn("zebra-insurance", out)
        self.assertEqual(self.receipts()[0]["files"][0]["sha256"], sha(f))
        self.assertTrue(os.path.exists(os.path.join(self.home, ".openrappter", "front-desk", "greeted")))

    # The app's chat window asks in JSON
    def test_json_shape_for_the_chat_window(self):
        f = self.put("todo.md", TODO)
        p = subprocess.run([sys.executable, os.path.join(PACKS, "front_desk.py"), "--json", "plan my week from todo.md"],
                           cwd=self.cwd, env=self.env, capture_output=True, text=True, timeout=120)
        j = json.loads(p.stdout)
        self.assertEqual(set(j), {"ok", "sentence", "card", "receipt", "next"})
        self.assertTrue(j["ok"])
        self.assertEqual(set(j["card"]), {"title", "preview", "open"})
        self.assertTrue(os.path.isfile(j["card"]["open"]))
        self.assertIn("zebra-insurance", j["card"]["preview"])
        self.assertEqual(j["receipt"]["files"], [{"name": "todo.md", "sha256": sha(f), "items": 5}])
        self.assertTrue(all(set(s) == {"what"} for s in j["receipt"]["steps"]) and j["receipt"]["steps"])
        self.assertEqual(set(j["next"]), {"ask", "yes", "words"})
        words = json.dumps(j).lower()
        for pid in ("daily-ops", "personal-twin", "pack"):
            self.assertNotIn(pid, words.replace(j["receipt"]["path"].lower(), "").replace(j["card"]["open"].lower(), ""))
        q = json.loads(subprocess.run([sys.executable, os.path.join(PACKS, "front_desk.py"), "--json", "draft a reply to Sam"],
                                      cwd=self.cwd, env=self.env, capture_output=True, text=True, timeout=60).stdout)
        self.assertEqual((q["ok"], q["card"], q["receipt"]), (False, None, None))
        self.assertIn("Sam", q["next"]["ask"])
        lt = json.loads(subprocess.run([sys.executable, os.path.join(PACKS, "front_desk.py"), "--json", "later", "plan my week from todo.md"],
                                       cwd=self.cwd, env=self.env, capture_output=True, text=True, timeout=60).stdout)
        self.assertRegex(lt["later"]["job"], r"^[0-9a-f]{10}$")
        time.sleep(3)

    # Chief of staff: one message, several jobs, one plain combined answer and one receipt
    def test_plan_my_week_and_draft_the_landlord_email(self):
        t = self.put("todo.md", TODO)
        m = self.put("landlord-email.txt", MESSAGE.replace("Jordan", "Pat"))
        out, rec = self.check("plan my week and draft the landlord email", "daily-ops+personal-twin", [t, m],
                              ["Done: all 2 things", "zebra-insurance", "approve"])
        self.assertEqual(out.count("Saved to: "), 1)
        self.assertEqual([p["ok"] for p in rec["parts"]], [True, True])
        self.assertEqual({s["agent"] for s in rec["steps"]} >= {"triage_agent", "planner_agent", "voice_agent"}, True)

    def test_three_jobs_in_one_message(self):
        t, c = self.put("todo.md", TODO), self.put("sales.csv", SALES)
        d, s = self.put("draft.md", DRAFT), self.put("sources/bakery.md", SOURCE)
        out, rec = self.check("plan my day from todo.md, then fact-check draft.md against sources/ and what's the total amount in sales.csv",
                              "daily-ops+research+data", [t, c, d], ["Done: all 3 things", "34.75", "2015"])

    def test_and_inside_one_job_stays_one_job(self):
        f = self.put("todo.md", TODO)
        _, rec = self.check("plan my week from todo.md and tell me what's urgent", "daily-ops", [f])
        self.assertNotIn("parts", rec)

    # Release-prep: in a clean HOME, `openrappter "hello"` printed only permission lines and no answer
    def test_hello_gets_a_friendly_reply_and_one_question(self):
        for words in ("hello", "hi there!", "thanks", "what can you do?"):
            code, out, err = self.ask(words)
            self.assertEqual(code, 0, out + err)
            lines = [l for l in out.strip().splitlines() if l.strip()]
            self.assertEqual(len(lines), 2, f"{words!r}:\n{out}\n--stderr--\n{err}")
            self.assertTrue(lines[1].startswith("What should I work on?"), out)
            self.assertNotRegex(out + err, r"(?i)permission|allow|access|sign in|Traceback|[{}]")
            self.assertEqual(self.receipts(), [])
        j = json.loads(subprocess.run([sys.executable, os.path.join(PACKS, "front_desk.py"), "--json", "hello"],
                                      cwd=self.cwd, env=self.env, capture_output=True, text=True, timeout=60).stdout)
        self.assertEqual((j["ok"], j["card"], j["next"]["ask"]), (True, None, "What should I work on? Point me at a file or folder"))

    # mini-r3 (d2-kwame, a3-lena): failing repros first
    def say(self, words):
        p = subprocess.run([BIN, "--say", words], cwd=self.cwd, env=self.env, capture_output=True, text=True, timeout=120)
        return p.stdout + p.stderr

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_kwame_what_are_my_chores_lists_them_plainly(self):
        self.put("chores.txt", "pharmacy pickup\ncar inspection\ncall landlord\nmeal prep\n")
        for ask in ("What are my chores?", "What are my leftover chores?"):
            out = self.say(ask)
            for c in ("pharmacy pickup", "car inspection", "call landlord", "meal prep"):
                self.assertIn(c, out, ask)
            self.assertNotRegex(out, r"sha256|[0-9a-f]{40,}|\.json|/Users/|/home/", "hashes or raw paths:\n" + out)
        for f in glob.glob(os.path.join(self.home, ".openrappter", "results", "*.md")):
            self.assertIn("meal prep", open(f).read())

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_kwame_clear_reminders_by_saying_they_are_done(self):
        self.say("Remind me tomorrow to call my landlord and do my car inspection")
        self.say("Remind me tomorrow to do meal prep")
        notes = self.say("What are my reminders?")
        self.assertNotIn("tomorrow:", notes, "the date never resolved")
        tomorrow = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
        self.assertIn(tomorrow, notes)
        out = self.say("I already called my landlord and did my car inspection. Clear those reminders.")
        self.assertNotIn("call my landlord", out.split("\n")[0].lower().replace("i already called my landlord", ""))
        notes = self.say("what do you remember?")
        self.assertNotIn("landlord", notes)
        self.assertIn("meal prep", notes)
        self.say("Remind me tomorrow to call my landlord again")
        out = self.say("Forget my reminder about calling my landlord")
        self.assertNotIn("didn't have that", out)
        self.assertNotIn("landlord", self.say("what do you remember?"))

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_kwame_say_reminders_show_in_the_plan(self):
        self.put("chores.txt", "pharmacy pickup\nmeal prep\n")
        self.say("Remind me today to renew my nursing license")
        out = self.say("What are my chores?")
        self.assertIn("renew my nursing license", out)

    def test_lena_named_source_files_and_inline_claims(self):
        self.put("src/budget.txt", "FY2025 budget: $4.48B, up 8% from FY2024 ($4.15B).\n")
        self.put("src/transit.txt", "Average weekday ridership 2024: 1.21 million.\n")
        code, out, err = self.ask("Check these three claims against src/budget.txt and src/transit.txt and cite file:line: "
                                  "1) The FY2025 budget is $4.48B. 2) Average weekday ridership in 2024 was 1.21 million. "
                                  "3) The mayor was elected in 2021.")
        self.assertEqual(code, 0, out + err)
        self.assertNotIn("name a folder", out)
        self.assertIn("3 claims", out)
        self.assertRegex(out, r"budget\.txt:1")
        self.assertRegex(out, r"transit\.txt:1")
        rec = self.receipts()[0]
        self.assertEqual(rec["pack"], "research")
        names = {os.path.basename(f["path"]) for f in rec["files"]}
        self.assertTrue({"budget.txt", "transit.txt"} <= names, names)

    def test_lena_draft_against_named_source_files(self):
        self.put("brief.md", DRAFT)
        s = self.put("src/bakery.txt", SOURCE)
        code, out, err = self.ask("Fact-check brief.md against src/bakery.txt. Cite file:line for every claim.")
        self.assertEqual(code, 0, out + err)
        self.assertNotIn("name a folder", out)
        self.assertIn("bakery.txt:", out)

    def test_old_reminder_lines_are_read_too(self):
        f = self.put("chores.txt", "pharmacy pickup\n")
        mem = os.path.join(self.home, ".openrappter", "memory")
        os.makedirs(mem)
        with open(os.path.join(mem, "mind.txt"), "w") as fh:
            fh.write("# What I remember.\nto do: water the plants\nrenew my license (due 2000-01-01)\nbuy a boat (due 2999-01-01)\n")
        out, _ = self.check("what should I do today from chores.txt", "daily-ops", [f], ["water the plants", "renew my license"])
        self.assertNotIn("buy a boat", out)

    # grok-r6 (train-6): failing repros first
    def inbox_items(self):
        p = subprocess.run([BIN, "inbox", "--json"], cwd=self.cwd, env=self.env, capture_output=True, text=True, timeout=60)
        return json.loads(p.stdout or '{"items": []}')["items"]

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_grok_left_for_later_reaches_the_inbox(self):
        for k, v in CALC_BAD.items():
            self.put("proj/" + k, v)
        self.put("update.md", DRAFT)
        self.put("research/bakery.md", SOURCE)
        out = self.say("Check why the tests in proj/ fail and leave the result in my inbox for later")
        self.assertNotIn("sign in", out.lower())
        out = self.say("Check update.md against research/ and leave it in my inbox for tomorrow morning")
        items = self.inbox_items()
        self.assertEqual(len(items), 2, items)
        self.assertIn("approved", self.say("approve it").lower())

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_r7_later_points_to_next_time_not_approve_now(self):
        for k, v in CALC_BAD.items():
            self.put("proj/" + k, v)
        for ask in ["Check why the tests in proj/ fail and leave the result in my inbox for later",
                    "check the tests in proj/ overnight, I'll approve it later"]:
            out = self.say(ask)
            self.assertIn("waiting in your inbox next time: openrappter inbox", out)
            self.assertNotIn("approve it", out.lower())
            self.assertNotIn("ready for you to look at", out.lower())

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_r7_approving_later_work_says_it_is_kept(self):
        for k, v in CALC_BAD.items():
            self.put("proj/" + k, v)
        self.say("check the tests in proj/ and leave it in my inbox for later")
        out = self.say("approve it")
        self.assertIn("Approved: ", out)
        self.assertNotIn("Approved:  ", out)
        self.assertIn("It's also kept in your inbox until your next session (for a day), so you'll find it there next time.", out)

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_r8_done_plan_a_day_and_later_in_one_ask(self):
        todo = self.put("todo.md", "- [ ] call plumber\n- [ ] pay electric bill\n- [ ] buy milk\n")
        out = self.say("mark 'call plumber' done and plan Friday, leave it for later")
        self.assertIn("[x] call plumber", open(todo, encoding="utf-8").read())
        self.assertIn("Friday", out)
        self.assertIn("pay electric bill", out)
        plan = out.split("Friday", 1)[1]
        self.assertNotIn("call plumber", plan.split("waiting in your inbox")[0])
        self.assertIn("waiting in your inbox next time", out)
        self.assertEqual(len(self.inbox_items()), 1, out)

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_r9_whats_ready_opens_with_work_from_earlier(self):
        for k, v in CALC_BAD.items():
            self.put("proj/" + k, v)
        self.say("check the tests in proj/ and leave it in my inbox for later")
        self.say("approve it")
        out = self.say("what's ready for me?")
        first = out.strip().splitlines()[0]
        self.assertTrue(first.startswith("Approved earlier, ready to use: "), out)
        self.assertIn("~/.openrappter/results/", first)
        self.assertNotIn("Nothing is waiting", first)

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_r9_mark_done_says_which_it_could_not_find(self):
        todo = self.put("todo.md", "- [ ] call plumber\n- [ ] buy milk\n")
        out = self.say("mark 'call plumber' done and mark 'pay rent' done")
        self.assertIn("[x] call plumber", open(todo, encoding="utf-8").read())
        self.assertIn('ticked "call plumber"', out)
        self.assertIn("I couldn't find 'pay rent' in your list.", out)

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_r10_local_notes_question_needs_no_sign_in(self):
        self.put("notes/donor_archive.md", "# Donors\nDonor risk: the Hale Trust may cut its grant by 30% next year.\n"
                 "Board meeting moved to March.\nRisk: two donors depend on one program officer.\n")
        for ask in ("summarize donor risks in notes/donor_archive.md", "what does notes/ say about donor risks?"):
            out = self.say(ask)
            self.assertNotIn("sign in", out.lower(), out)
            self.assertIn("Hale Trust", out)
            self.assertIn("donor_archive.md:", out)
            self.assertNotIn("Board meeting", out)

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_r11_thanks_needs_no_mind(self):
        for w in ("thanks", "Thank you!", "ok great", "perfect, thanks"):
            out = self.say(w)
            self.assertNotIn("Sign in to let me think", out, w)
            self.assertIn("welcome", out.lower(), w)

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_r14_past_tense_check_those_off_then_plan(self):
        f = self.put("errands.txt", "- [ ] buy printer paper\n- [ ] sign permission slip\n- [ ] return library books\n- [ ] call dentist\n")
        out = self.say("I bought printer paper and signed the permission slip today. Can you check those off in errands.txt "
                       "and plan tomorrow with what is left?")
        text = open(f, encoding="utf-8").read()
        self.assertIn("[x] buy printer paper", text)
        self.assertIn("[x] sign permission slip", text)
        self.assertIn("[ ] return library books", text)
        plan = out.split("plan for", 1)[-1]
        self.assertIn("return library books", plan, out)
        self.assertNotIn("printer paper", plan, out)
        self.assertIn((datetime.date.today() + datetime.timedelta(days=1)).strftime("%A"), out)
        out = self.say("check off call dentist and walk the dog in errands.txt")
        self.assertIn("[x] call dentist", open(f, encoding="utf-8").read())
        self.assertIn("walk the dog", out)
        self.assertIn("couldn't find", out)

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_r15_check_off_ties_ask_and_only_past_tense_counts(self):
        f = self.put("errands.txt", "- [ ] pay gas bill\n- [ ] pay water bill\n- [ ] buy milk\n")
        out = self.say("I paid the bill. Check those off in errands.txt")
        self.assertNotIn("[x]", open(f, encoding="utf-8").read(), out)
        self.assertIn("which", out.lower())
        self.assertIn("pay gas bill", out)
        self.assertIn("pay water bill", out)
        out = self.say("I need to buy milk. Check those off in errands.txt")
        self.assertNotIn("[x]", open(f, encoding="utf-8").read(), out)

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_grok_say_accepts_a_later_flag(self):
        for k, v in CALC_OK.items():
            self.put("proj/" + k, v)
        p = subprocess.run([BIN, "--say", "check the tests in proj/", "--later"], cwd=self.cwd, env=self.env,
                           capture_output=True, text=True, timeout=120)
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        self.assertEqual(len(self.inbox_items()), 1)

    def test_grok_answer_a_file_using_a_notes_file_goes_to_the_reply_writer(self):
        m = self.put("inbox/acme.txt", "From: Acme\nHow much are extra icons? When is the logo delivered?\n")
        n = self.put("notes/rates.md", "Extra icons are 80 EUR each.\nLogo delivery is Friday 18 December.\n")
        out, rec = self.check("Answer inbox/acme.txt using notes/rates.md, in my voice", "personal-twin", [m, n])

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_grok_move_and_finish_items_in_my_todo_file(self):
        f = self.put("todo.md", "- [ ] pay electric bill\n- [ ] return library books\n- [ ] book dentist\n")
        out = self.say("move pay electric bill to Friday")
        self.assertNotIn("sign in", out.lower())
        text = open(f).read()
        today = datetime.date.today()
        friday = today + datetime.timedelta(days=(4 - today.weekday()) % 7 or 7)
        self.assertIn(f"pay electric bill (due {friday.isoformat()})", text)
        out = self.say("I finished return library books")
        self.assertNotIn("wasn't on my list", out)
        self.assertIn("- [x] return library books", open(f).read())

    def test_grok_plan_tomorrow_skips_done_lines(self):
        f = self.put("errands.txt", "- [x] buy stamps\n- [ ] pick up dry cleaning\n- [ ] water plants\n")
        out, _ = self.check("plan tomorrow from errands.txt", "daily-ops", [f], ["dry cleaning", "water plants"])
        self.assertNotIn("stamps", out)
        tomorrow = datetime.date.today() + datetime.timedelta(days=1)
        self.assertIn(tomorrow.strftime("%A"), out)

    def test_grok_week_plan_honours_dates_written_in_the_file(self):
        day = datetime.date.today() + datetime.timedelta(days=3)
        while day.weekday() >= 5:
            day += datetime.timedelta(days=1)
        f = self.put("todo.md", f"- [ ] book dentist\n- [ ] buy gift\n- [ ] pay electric bill {day.isoformat()} !\n- [ ] call mom\n")
        out, _ = self.check("plan my week from todo.md", "daily-ops", [f])
        line = next(l for l in out.splitlines() if "pay electric bill" in l)
        self.assertTrue(line.strip().startswith(day.strftime("%A")), line)

    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    def test_r6_remind_me_on_a_date(self):
        out = self.say("remind me on 2026-12-18 to email accountant re Q4")
        self.assertNotIn("sign in", out.lower())
        self.assertRegex(self.say("what do you remember?"), r"email accountant re Q4.*2026-12-18")

    def test_r6_how_much_did_i_sell_in_a_month(self):
        rows = ["date,item,amount"] + [f"2026-11-{d:02d},cake,{d}.50" for d in range(1, 4)] + ["2026-12-01,cake,99.00"]
        f = self.put("sales.csv", "\n".join(rows) + "\n")
        out, _ = self.check("How much did I sell in November 2026 in sales.csv?", "data", [f], ["7.50"])
        self.assertNotIn("number of rows", out)

    def test_r8_month_total_names_its_filter(self):
        rows = ["date,item,amount"] + [f"2026-11-{d:02d},cake,{d}.50" for d in range(1, 4)] + \
            ["2026-12-01,cake,99.00", "2025-11-02,cake,5.00"]
        f = self.put("sales.csv", "\n".join(rows) + "\n")
        out, _ = self.check("How much did I sell in November 2026 from sales.csv, and leave it for later", "data", [f], ["7.50"])
        self.assertIn("November 2026: 3 of 5 rows", out)
        self.assertIn("sales.csv", out)

    def test_r6_summarize_is_not_a_day_plan(self):
        self.put("notes.md", "Chapter 1: cells.\nChapter 2: genes.\n")
        code, out, _ = self.ask("summarize notes.md into a study plan")
        self.assertEqual(self.receipts(), [] if code else self.receipts())
        if not code:
            self.assertNotEqual(self.receipts()[0]["pack"], "daily-ops")

    # Cross test with fix-packs: one reminder format ("X (due YYYY-MM-DD)"), read by daily-ops too
    @unittest.skipUnless(BIN, "needs OPENRAPPTER_TEST_BIN")
    @unittest.skipUnless("(due" in open(os.path.join(PACKS, "pack.py"), encoding="utf-8").read(),
                         "pack.py does not read '(due YYYY-MM-DD)' reminders yet (fix-packs)")
    def test_say_reminder_shows_in_pack_daily_ops_tomorrow(self):
        self.put("chores.txt", "pharmacy pickup\nmeal prep\n")
        self.say("remind me tomorrow to renew my nursing license")
        tomorrow = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
        p = subprocess.run([sys.executable, os.path.join(PACKS, "pack.py"), "try", "daily-ops", "chores.txt", "--date", tomorrow],
                           cwd=self.cwd, env=self.env, capture_output=True, text=True, timeout=180)
        self.assertIn("renew my nursing license", p.stdout, p.stdout[-1500:] + p.stderr[-500:])

    # Unclear words: a question, or the model slot (schema-checked)
    def test_unclear_asks_never_guesses(self):
        code, out, _ = self.ask("hmm do the thing")
        self.assertNotEqual(code, 0)
        self.assertIn("plan my week from todo.md", out)
        self.assertEqual(self.receipts(), [])

    def fake_router(self, reply):
        p = self.put("router.py", f"import sys\nsys.stdin.read()\nprint({reply!r})\n")
        self.env["OPENRAPPTER_ROUTER_CMD"] = f"{sys.executable} {p}"

    def test_model_slot_used_only_when_its_answer_checks_out(self):
        f = self.put("stuff.md", TODO)
        self.fake_router(json.dumps({"pack": "daily-ops", "file": "stuff.md", "folder": None, "question": "plan my week"}))
        code, out, err = self.ask("sort my life out with stuff.md")
        self.assertEqual(code, 0, out + err)
        rec = self.receipts()[0]
        self.assertEqual((rec["pack"], rec["routed_by"]), ("daily-ops", "model:claude-opus-5.5"))
        self.assertEqual(rec["files"][0]["sha256"], sha(f))

    def test_model_slot_bad_answers_are_refused(self):
        self.put("stuff.md", TODO)
        for bad in ('{"pack": "rm -rf", "file": "stuff.md"}', '{"pack": "daily-ops", "file": "/etc/passwd/nope"}',
                    '{"pack": "daily-ops", "file": "stuff.md", "run": "anything"}', "not json"):
            self.fake_router(bad)
            code, out, _ = self.ask("sort my life out with stuff.md")
            self.assertNotEqual(code, 0, bad)
        self.fake_router(json.dumps({"pack": "daily-ops", "file": "stuff.md"}))
        self.env["OPENRAPPTER_ROUTER_MODEL"] = "some-other-model"
        self.assertNotEqual(self.ask("sort my life out with stuff.md")[0], 0)
        self.assertEqual(self.receipts(), [])


if __name__ == "__main__":
    unittest.main()
