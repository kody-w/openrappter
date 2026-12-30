"""Micro repros of the synthetic-user panel-1 friction points (synthetic-user panel 1 report).

Each repro runs a build the way a person does (`pack ...`, `openrappter ...`) with HOME pointed at a scratch folder
inside this repo. A build is chosen with REPRO_PACKS (its packs/ folder) and REPRO_BIN (its openrappter program);
both default to this checkout. tests/repro/run.py runs every repro on the old build (each must FAIL) and on the new
build (each must PASS), the good/bad discipline of frames-parked learn_new_frame_frame.py.

The user-file and daily-ops repros each carry a large, messy, real-world case (a 160-item todo.md, a 300-row CSV, an
80-file notes folder): models and hand-written demos fail mostly as data grows, so small demos alone prove little.

  python3 tests/repro/repro_test.py              # this checkout
  python3 tests/repro/run.py OLD_DIR NEW_DIR     # before/after table
"""
import csv
import datetime as dt
import http.server
import json
import os
import random
import re
import shutil
import socket
import subprocess
import sys
import threading
import unittest
from decimal import Decimal

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
PACKS = os.path.abspath(os.environ.get("REPRO_PACKS") or os.path.join(REPO, "packs"))
BIN = os.path.abspath(os.environ.get("REPRO_BIN") or os.path.join(REPO, "target", "release", "openrappter"))
SCRATCH = os.path.join(REPO, "tests", ".repro-scratch")
sys.path.insert(0, HERE)
import frame_tasks  # noqa: E402

DEMO_WORDS = ("Build server", "Q3 budget", "slides", "project-history.md", "usage-survey.md", "slug.py", "offsite", "Show HN")


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


class Repro(unittest.TestCase):
    def setUp(self):
        self.home = os.path.join(SCRATCH, self.id().rsplit(".", 1)[-1])
        shutil.rmtree(self.home, ignore_errors=True)
        os.makedirs(self.home)
        dead = free_port()
        self.env = {k: v for k, v in os.environ.items() if k not in ("GITHUB_TOKEN", "GH_TOKEN")}
        self.env.update(HOME=self.home, USERPROFILE=self.home, OPENRAPPTER_MIND=f"http://127.0.0.1:{dead}",
                        OPENRAPPTER_OWN_PORT=str(dead), OPENRAPPTER_OWN_MIND="1", OPENRAPPTER_NO_LOGIN_ITEM="1",
                        PYTHONDONTWRITEBYTECODE="1", GH_CONFIG_DIR=os.path.join(self.home, ".gh"))

    def tearDown(self):
        shutil.rmtree(self.home, ignore_errors=True)

    def write(self, rel, text, newline=None):
        p = os.path.join(self.home, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8", newline=newline) as f:
            f.write(text)
        return p

    def pack(self, *args, ok=True):
        p = subprocess.run([sys.executable, os.path.join(PACKS, "pack.py"), *args], cwd=self.home, env=self.env,
                           capture_output=True, text=True, timeout=300)
        if ok:
            self.assertEqual(p.returncode, 0, f"pack {' '.join(args)} exit {p.returncode}\n{p.stdout[-3000:]}\n{p.stderr[-2000:]}")
        return p.stdout + p.stderr

    def orp(self, *args, env=None):
        p = subprocess.run([BIN, *args], cwd=self.home, env=env or self.env, capture_output=True, text=True, timeout=120,
                           stdin=subprocess.DEVNULL)
        return p.returncode, p.stdout + p.stderr

    def no_demo(self, out):
        for w in DEMO_WORDS:
            self.assertNotIn(w, out, f"replayed the built-in demo ({w!r})")


# ---------------- fix 1: packs use the person's own files ----------------

def messy_todo(seed=7, n=160):
    """A real-looking to-do list: headings, blanks, bullets, checkboxes, '!' priorities, weekday names, ISO dates,
    an impossible date, CRLF line ends and a BOM. Returns (text, ref, expected plan for ref, expected for ref+1)."""
    rnd = random.Random(seed)
    ref = dt.date(2026, 12, 17)  # a Thursday
    verbs = ["call", "email", "pay", "book", "fix", "buy", "send", "renew", "clean", "review", "file", "return", "order"]
    nouns = ["dentist", "landlord", "car insurance", "gym", "Grandma", "vet", "plumber", "tax form", "passport",
             "library books", "school forms", "electric bill", "phone plan", "Sam's gift", "gutters", "bike tyre"]
    lines, truth = ["# Errands and chores", ""], []
    for i in range(n):
        title = f"{rnd.choice(verbs)} {rnd.choice(nouns)} #{i:03d}"
        done = rnd.random() < 0.2
        prio = rnd.choice([0, 0, 0, 1, 2, 3])
        kind = rnd.choice(["none", "none", "iso", "iso", "tomorrow", "weekday", "today", "past"])
        if kind == "iso":
            d = ref + dt.timedelta(days=rnd.randint(-3, 10)); tok = d.isoformat()
        elif kind == "past":
            d = ref - dt.timedelta(days=rnd.randint(1, 20)); tok = d.isoformat()
        elif kind == "tomorrow":
            d, tok = ref + dt.timedelta(days=1), rnd.choice(["tomorrow", "Tomorrow"])
        elif kind == "today":
            d, tok = ref, "today"
        elif kind == "weekday":
            wd = rnd.randrange(7); names = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
            d = ref + dt.timedelta(days=(wd - ref.weekday()) % 7)
            tok = rnd.choice([names[wd], ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][wd]])
        else:
            d, tok = None, ""
        box = rnd.choice(["- [x] " if done else "- [ ] ", "[X] " if done else "[ ] ", "* [x] " if done else "* "]) if done or rnd.random() < 0.7 else ""
        if done and not box.strip().startswith(("[x", "[X", "- [x", "* [x")):
            box = "- [x] "
        bangs = ("!" * prio) if prio else ""
        parts = [title] + ([tok] if tok else []) + ([bangs] if bangs else [])
        lines.append(box + " ".join(parts))
        truth.append({"title": title, "date": d, "priority": prio, "done": done})
        if i % 25 == 24:
            lines += ["", f"## Week block {i // 25}", ""]
    lines.append("- [ ] check the 2026-02-30 thing")  # impossible date stays in the title, no date
    truth.append({"title": "check the 2026-02-30 thing", "date": None, "priority": 0, "done": False})
    text = "\ufeff" + "\r\n".join(lines) + "\r\n"

    def expect(target):
        keep = [t for t in truth if not t["done"] and ((t["date"] and t["date"] <= target) or (t["date"] is None and target == ref))]
        return [t["title"] for t in sorted(keep, key=lambda t: -t["priority"])]
    return text, ref, expect(ref), expect(ref + dt.timedelta(days=1))


def messy_csv(seed=11, n=300):
    """300 orders: a BOM, money with $ and thousands commas, refunds in parentheses, blank cells, a repeated header,
    quoted commas, mixed-case regions. Returns (text, total of paid amounts, rows, top region)."""
    rnd = random.Random(seed)
    regions = ["North", "south", "East", "West", "Central"]
    out = [["Order ID", "Customer", "Region", "Amount", "Status"]]
    total, by = Decimal(0), {}
    for i in range(n):
        cents = rnd.randint(150, 250000)
        amt = Decimal(cents) / 100
        refund = rnd.random() < 0.08
        val = -amt if refund else amt
        cell = (f"(${amt:,.2f})" if refund else rnd.choice([f"${amt:,.2f}", f"{amt:.2f}", f"{amt:,.2f}"]))
        reg = rnd.choice(regions)
        reg_cell = rnd.choice([reg, reg.upper(), reg.lower()])
        if rnd.random() < 0.03:
            cell, val = "", None
        out.append([f"A-{1000 + i}", f"Smith, {rnd.choice(['Ann', 'Bo', 'Cy'])}", reg_cell, cell, "refund" if refund else "paid"])
        if val is not None:
            total += val
            by[reg.lower()] = by.get(reg.lower(), Decimal(0)) + val
        if i == 150:
            out.append(["Order ID", "Customer", "Region", "Amount", "Status"])
    buf = []
    import io
    s = io.StringIO()
    csv.writer(s, lineterminator="\n").writerows(out)
    return "\ufeff" + s.getvalue(), total, n, max(by, key=by.get)


def long_notes(seed=5, files=80):
    """An 80-file notes folder of mixed real-life jottings, with the style rules and the facts that matter buried deep."""
    rnd = random.Random(seed)
    filler = ["Picked up groceries after work.", "Need to water the plants on Sunday.", "Team lunch was fine.",
              "Remember to back up the laptop.", "The train was late again this morning.", "Read two chapters tonight."]
    notes = {}
    for i in range(files):
        body = [f"# Notes {i:02d}", ""] + [f"- {rnd.choice(filler)}" for _ in range(rnd.randint(8, 25))]
        notes[f"notes/{2026 + i // 40}/week-{i:02d}.md"] = "\n".join(body) + "\n"
    notes["notes/2026/week-37.md"] += ("\n## Acme glossary\n- For Acme: always use 'customer' never 'client'.\n"
                                       "- Acme wants metric units in everything.\n")
    notes["notes/2027/week-52.md"] += "\n- The Acme kickoff is on 14 January in the Lisbon office for every client team.\n"
    notes["notes/2027/week-61.md"] += "\n- The Acme pilot shipped 1,250 lb of samples to 3 client sites, about 40 miles apart.\n"
    notes["notes/2026/week-05.md"] = "Hi Jordan,\n\nThanks for the note, all good here.\n\nCheers,\nPriya\n"
    notes["notes/2026/week-06.md"] = "Hi Sam,\n\nYes, the invoice went out on Friday.\n\nCheers,\nPriya\n"
    return notes


class OwnFiles(Repro):
    """Panel-1 friction #2, #3, #4, #6 (fix 1): try and first-run read the person's files, not the demo."""

    def test_frame_tasks_todo_and_glossary(self):
        sys.path.insert(0, os.path.join(PACKS, "agents"))
        try:
            import importlib
            sys.modules.pop("user_files", None)
            u = importlib.import_module("user_files")
        except ImportError as e:
            self.fail(f"no reader for the person's to-do lists and notes: {e}")
        finally:
            sys.path.remove(os.path.join(PACKS, "agents"))
        for t in frame_tasks.TODO_TASKS + frame_tasks.GLOSSARY_TASKS:
            g = dict(vars(u))
            if t.get("probe"):
                with self.assertRaises(Exception, msg="the lie probe must fail"):
                    exec(t["test"], g)
                continue
            exec(t["test"], g)

    def test_daily_ops_small_todo_file(self):
        self.write("todo.txt", "email accountant re Q4 !!\npick up dry cleaning\n[x] already did this\nbuy stamps tomorrow\n")
        out = self.pack("try", "daily-ops", "--import", "todo.txt", "--date", "2026-12-17")
        self.no_demo(out)
        i, j = out.find("email accountant re Q4"), out.find("pick up dry cleaning")
        self.assertTrue(0 <= i < j, out)
        self.assertNotIn("already did this", out.split("Tomorrow")[0])
        self.assertIn("buy stamps", out)

    def test_daily_ops_large_messy_todo(self):
        text, ref, today, tomorrow = messy_todo()
        self.assertGreaterEqual(len(today), 60)
        self.write("todo.md", text, newline="")
        out = self.pack("try", "daily-ops", "todo.md", "--date", ref.isoformat())
        self.no_demo(out)
        self.assertIn(f"{len(today)} things for today", out)
        plan = os.path.join(self.home, "OpenRappter", "daily-ops", f"plan-{ref.isoformat()}.md")
        with open(plan, encoding="utf-8") as f:
            got = [re.sub(r"^- \[ \] ", "", l.rstrip("\n")).split("  (")[0] for l in f if l.startswith("- [ ] ")]
        self.assertEqual(got[:len(today)], today)
        tom = os.path.join(self.home, "OpenRappter", "daily-ops", f"plan-{(ref + dt.timedelta(days=1)).isoformat()}.md")
        with open(tom, encoding="utf-8") as f:
            got2 = [re.sub(r"^- \[ \] ", "", l.rstrip("\n")).split("  (")[0] for l in f if l.startswith("- [ ] ")]
        self.assertEqual(got2, tomorrow)

    def test_research_checks_my_claims_against_my_sources(self):
        notes = long_notes()
        for rel, t in notes.items():
            self.write(rel, t)
        self.write("claims.md", "The Acme kickoff is on 14 January in the Lisbon office.\n"
                                "The Acme pilot shipped 2,000 lb of samples to 3 client sites.\n"
                                "Acme doubled its revenue last year.\n")
        out = self.pack("try", "research", "--import", "notes", "--claims", "claims.md")
        self.no_demo(out)
        self.assertRegex(out, r"(?i)verified.*kickoff.*week-52\.md:\d+")
        self.assertRegex(out, r"(?i)contradicted.*2,000 lb")
        self.assertRegex(out, r"(?i)unsupported.*doubled its revenue")

    def test_personal_twin_drafts_from_long_notes_with_style(self):
        for rel, t in long_notes().items():
            self.write(rel, t)
        out = self.pack("try", "personal-twin", "notes", "--message",
                        "Hi Priya, when and where is the Acme kickoff? And how much did the pilot ship?", "--to", "Jordan")
        self.no_demo(out)
        self.assertIn("Hi Jordan", out)
        self.assertIn("14 January in the Lisbon office", out)
        self.assertIn("customer team", out)            # Acme glossary: 'customer' never 'client'
        self.assertIn("567.0 kg", out)                 # metric: 1,250 lb
        self.assertIn("64.4 km", out)                  # metric: 40 miles
        self.assertNotIn("client", out.split("Hi Jordan", 1)[1].split("Cheers")[0])
        self.assertIn("Cheers,\nPriya", out)

    def test_data_large_messy_csv(self):
        text, total, rows, top = messy_csv()
        self.write("orders.csv", text, newline="")
        out = self.pack("try", "data", "orders.csv")
        self.no_demo(out)
        self.assertIn(f"{rows} rows", out)
        self.assertIn(f"{total:,.2f}", out)
        self.assertRegex(out.lower(), rf"most amount.*{top}|{top}.*biggest")

    def test_dev_runs_my_project_without_touching_it(self):
        self.write("proj/stats.py", "def average(xs):\n    return sum(xs) / (len(xs) - 1)\n")
        self.write("proj/test_stats.py", "import unittest\nfrom stats import average\n\nclass T(unittest.TestCase):\n"
                                         "    def test_average(self):\n        self.assertEqual(average([2, 4]), 3)\n")
        before = sorted(os.listdir(os.path.join(self.home, "proj")))
        out = self.pack("try", "dev", "proj", ok=False)
        self.no_demo(out)
        self.assertIn("test_average", out)
        self.assertRegex(out, r"(?i)not verified|fail")
        self.assertEqual(sorted(os.listdir(os.path.join(self.home, "proj"))), before, "polluted the project folder")

    def test_point_once_then_every_pack_uses_it(self):
        for rel, t in long_notes().items():
            self.write(rel, t)
        self.write("notes/todo.txt", "renew passport !!\nwater plants\n")
        self.pack("use", "notes")
        out = self.pack("try", "daily-ops", "--date", "2026-12-17")
        self.no_demo(out)
        self.assertIn("renew passport", out)


# ---------------- fix 2: a command-line sign-in ----------------

class FakeKernel(http.server.BaseHTTPRequestHandler):
    polls = 0

    def log_message(self, *a):
        pass

    def _send(self, body, code=200):
        b = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if self.path.startswith("/health"):
            return self._send({"status": "ok", "copilot": "\u2717", "model": "x", "agents": []})
        if self.path.startswith("/login/status"):
            return self._send({"pending": False})
        self._send({}, 404)

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        self.rfile.read(n)
        if self.path == "/login":
            return self._send({"user_code": "ABCD-1234", "verification_uri": "https://github.com/login/device", "expires_in": 900, "interval": 1})
        if self.path == "/login/poll":
            FakeKernel.polls += 1
            return self._send({"status": "ok" if FakeKernel.polls >= 2 else "pending"})
        if self.path.startswith("/chat"):
            return self._send({"error": "not signed in"}, 401)
        self._send({}, 404)


class SignIn(Repro):
    """Panel-1 friction #1 and #8 (fix 2)."""

    def test_signed_out_say_names_the_command_line_sign_in(self):
        code, out = self.orp("--say", "What are Acme's preferences?")
        self.assertIn("openrappter login", out)
        self.assertNotIn("open my menu", out)

    def test_login_shows_device_code_and_waits(self):
        FakeKernel.polls = 0
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeKernel)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        env = dict(self.env, OPENRAPPTER_LOGIN_FAKE_MIND="1", OPENRAPPTER_MIND=f"http://127.0.0.1:{srv.server_address[1]}")
        try:
            code, out = self.orp("login", env=env)
        finally:
            srv.shutdown()
        self.assertEqual(code, 0, out)
        self.assertIn("ABCD-1234", out)
        self.assertIn("github.com/login/device", out)
        self.assertRegex(out, r"(?i)signed in")


# ---------------- fix 3: human output ----------------

class HumanOutput(Repro):
    """Panel-1 friction #10 (fix 3): plain results, one next step, JSON only when asked."""

    def test_plain_by_default_json_when_asked(self):
        self.write("chores.txt", "take out recycling\nbook vet for Rex friday\n")
        out = self.pack("install", "daily-ops", "--import", "chores.txt")
        out += self.pack("first-run", "daily-ops", "--date", "2026-12-21")
        self.assertNotRegex(out, r"\{\s*\"", "raw JSON in plain output")
        self.assertNotRegex(out, r"\{'", "raw Python dict in plain output")
        self.assertNotRegex(out, r"homes/[0-9a-f]{8}-", "long room folder path in plain output")
        self.assertRegex(out, r"(?m)^Next: ")
        j = self.pack("first-run", "daily-ops", "--date", "2026-12-21", "--json")
        self.assertEqual(json.loads(j)["pack"], "daily-ops")


# ---------------- fix 4: hatch ideas that are not software ----------------

class Hatch(Repro):
    """Panel-1 friction #5 (fix 4)."""

    def test_service_idea_is_not_forced_into_a_cli_template(self):
        out = self.pack("hatch", "Match parents with vetted local math tutors by budget and schedule.", ok=False)
        self.assertNotIn("Show HN", out)
        self.assertNotRegex(out, r"(?i)command[- ]line|\bCLI\b|todo")
        self.assertRegex(out, r"(?i)service")
        self.assertNotRegex(out, r"(?m)^\s*VERIFIED\s+.*(match|vetted|budget)", "an unbuilt promise was marked verified")

    def test_website_idea_keeps_its_nouns(self):
        out = self.pack("hatch", "A website where customers pre-order birthday cakes and pick a pickup time.", ok=False)
        self.assertNotIn("Show HN", out)
        self.assertRegex(out, r"(?i)birthday cakes?")
        self.assertRegex(out, r"(?i)UNVERIFIED.*pre-order")


# ---------------- fix 5: the record shows pack runs ----------------

class Record(Repro):
    """Panel-1 friction #9 (fix 5)."""

    def test_record_and_stats_show_pack_runs(self):
        self.write("todo.txt", "call plumber\n")
        self.pack("try", "daily-ops", "todo.txt", "--date", "2026-12-17")
        self.pack("hatch", "A shared grocery list for roommates that splits the bill automatically.", ok=False)
        _, rec = self.orp("--record")
        self.assertRegex(rec, r"Daily Ops")
        self.assertRegex(rec, r"(?i)hatch|Company Pack")
        _, st = self.orp("--welcome", "stats")
        self.assertRegex(st, r"(?i)pack runs?: *2|2 pack runs")
        self.assertNotRegex(st, r"^\s*\{")


# ---------------- the rest: launch claims ----------------

class LaunchClaims(Repro):
    """Panel-1 friction #7: numbers that differ are contradicted, and verdicts come before the drafts."""

    def test_numbers_and_verdicts_first(self):
        self.write("grant.md", "# Reading Buddies\n\nReading Buddies raised scores by 8% in the pilot.\n"
                               "The program reached 1.21 million students in 2025.\n")
        self.write("claims.md", "Reading Buddies raised scores by 12% in the pilot.\nThe program reached 1.2M students in 2025.\n")
        out = self.pack("try", "launch", "--import", "grant.md", "--claims", "claims.md", ok=False)
        self.assertRegex(out, r"(?i)contradicted.*12%")
        self.assertRegex(out, r"(?i)verified.*1\.2M")
        k = out.lower().find("contradicted")
        self.assertTrue(0 <= k < max(out.find("Show HN"), 0) or "Show HN" not in out, "verdicts buried after the drafts")


if __name__ == "__main__":
    unittest.main(verbosity=2)
