"""Dev, Launch and Data on real input, "Grok Bot good": messy projects, spreadsheets and READMEs, results that
persist between runs, and a large case each.

  python3 tests/repro/grok2_test.py
"""
import os
import random
import re
import sys
import unittest
from decimal import Decimal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from exact_test import ExactRepro  # noqa: E402


class Dev(ExactRepro):
    def messy_project(self, extra=0):
        self.write("proj/pyproject.toml", "[project]\nname = 'calc'\n")
        self.write("proj/src/calc/__init__.py", "from .core import add, divide\n")
        self.write("proj/src/calc/core.py", "def add(a, b):\n    return a + b\n\n\ndef divide(a, b):\n    return a * b\n")
        self.write("proj/tests/test_core.py", "from calc import add, divide\n\n\ndef test_add():\n    assert add(2, 2) == 4\n\n\n"
                                              "def test_divide():\n    assert divide(6, 3) == 2\n")
        self.write("proj/tests/unit/test_more.py", "import unittest\nfrom calc import add\n\n\nclass More(unittest.TestCase):\n"
                                                   "    def test_add_negative(self):\n        self.assertEqual(add(-1, 1), 0)\n")
        self.write("proj/.venv/lib/test_vendor.py", "def test_vendor():\n    assert False, 'vendored code ran'\n")
        self.write("proj/node_modules/x/test_js.py", "def test_js():\n    assert False, 'node_modules ran'\n")
        for i in range(extra):
            self.write(f"proj/src/calc/m{i:03d}.py", f"def f{i}(x):\n    return x + {i}\n")
            if i % 4 == 0:
                self.write(f"proj/tests/test_m{i:03d}.py", f"from calc.m{i:03d} import f{i}\n\n\ndef test_f{i}():\n    assert f{i}(1) == {i + 1}\n")

    def snapshot(self):
        root = os.path.join(self.home, "proj")
        return sorted((os.path.relpath(os.path.join(d, f), root), os.path.getmtime(os.path.join(d, f)))
                      for d, _, fs in os.walk(root) for f in fs)

    def test_src_layout_plain_test_functions_and_vendored_folders(self):
        self.messy_project()
        before = self.snapshot()
        out = self.pack("try", "dev", "proj", ok=False)
        self.guard(out)
        self.assertIn("test_divide", out)
        self.assertNotIn("test_add_negative", out.split("NOT VERIFIED", 1)[1].split("\n")[0])
        self.assertRegex(out, r"(?i)3 tests? ran, 1 failing")
        self.assertNotIn("vendored code ran", out)
        self.assertNotIn("node_modules ran", out)
        self.assertEqual(self.snapshot(), before, "touched the project")

    def test_rerun_says_what_was_fixed(self):
        self.messy_project()
        self.pack("try", "dev", "proj", ok=False)
        self.write("proj/src/calc/core.py", "def add(a, b):\n    return a + b\n\n\ndef divide(a, b):\n    return a / b\n")
        out = self.pack("first-run", "dev", "proj", ok=False)
        self.assertIn("VERIFIED", out)
        self.assertRegex(out, r"(?i)fixed since last time: .*test_divide")
        self.write("proj/src/calc/core.py", "def add(a, b):\n    return a - b\n\n\ndef divide(a, b):\n    return a / b\n")
        out = self.pack("first-run", "dev", "proj", ok=False)
        self.assertRegex(out, r"(?i)newly failing since last time: .*test_add")

    def test_large_project(self):
        self.messy_project(extra=160)
        out = self.pack("try", "dev", "proj", ok=False)
        self.assertRegex(out, r"(?i)43 tests? ran, 1 failing")


def euro_csv(seed=4, n=5000):
    rnd = random.Random(seed)
    rows, total = ["Sales export;;;", "Generated 2026-12-01;;;", ";;;", "Order No;Store;Amount;Date"], Decimal(0)
    for i in range(n):
        cents = rnd.randint(100, 900000)
        v = Decimal(cents) / 100
        total += v
        amt = f"{v:,.2f}".replace(",", " ").replace(".", ",").replace(" ", ".")
        rows.append(f"{10000 + i};{rnd.choice(['Lyon', 'Nice', 'Paris'])};{amt};2026-11-{rnd.randint(1, 28):02d}")
    return "\n".join(rows) + "\n", total, n


class Data(ExactRepro):
    def test_european_export_with_title_rows(self):
        text, total, n = euro_csv(n=400)
        self.write("ventes.csv", text)
        out = self.pack("try", "data", "ventes.csv")
        self.guard(out)
        self.assertIn(f"{n} rows", out)
        self.assertIn(f"Amount total: {total:,.2f}", out)
        self.assertNotRegex(out, r"Order No total", "an ID column was added up")

    def test_rerun_says_what_changed(self):
        text, total, n = euro_csv(n=300)
        self.write("ventes.csv", text)
        self.pack("try", "data", "ventes.csv")
        self.write("ventes.csv", text + "99999;Lyon;1.000,50;2026-11-30\n" * 20)
        out = self.pack("first-run", "data", "ventes.csv")
        self.assertRegex(out, r"(?i)since last time: 20 more rows; Amount up 20,010\.00")

    def test_large(self):
        text, total, n = euro_csv()
        self.write("ventes.csv", text)
        out = self.pack("try", "data", "ventes.csv")
        self.assertIn(f"{n} rows", out)
        self.assertIn(f"Amount total: {total:,.2f}", out)


README = """# Tallyho [![build](https://img.shields.io/badge/build-passing-green.svg)](https://ci.example)

<p align="center"><img src="logo.png" width="120"></p>

Tallyho counts words in 3 seconds flat.

```bash
pip install tallyho==2.0.1
tallyho --port 8080 notes/
```

- Handles 10,000 files per run
- Works offline
"""


class Launch(ExactRepro):
    def test_messy_readme_code_and_badges_are_not_claims(self):
        self.write("proj/README.md", README)
        self.write("proj/docs/bench.md", "# Bench\n\nTallyho counts words in 3 seconds flat on a laptop.\n"
                                         "It handled 10,000 files per run in the benchmark.\n")
        out = self.pack("try", "launch", "--import", "proj", ok=False)
        self.guard(out)
        verdicts = re.findall(r"^\s*(VERIFIED|CONTRADICTED|UNSUPPORTED)\s+(.*?)\s{2}", out, re.M)
        claims = [c for _, c in verdicts]
        self.assertFalse(any(re.search(r"pip install|8080|img src|shields|badge", c) for c in claims), claims)
        self.assertIn(("VERIFIED", "Handles 10,000 files per run."), verdicts)
        self.assertRegex(out, r"(?m)^\s+Tallyho: \d of \d launch checks pass")

    def test_rerun_says_what_changed_and_releases_posts(self):
        self.write("proj/README.md", README)
        self.write("proj/docs/bench.md", "# Bench\n\nIt handled 10,000 files per run in the benchmark.\n")
        self.pack("try", "launch", "--import", "proj", ok=False)
        self.write("proj/docs/offline.md", "# Offline\n\nTested on a plane: Tallyho works offline.\n")
        out = self.pack("first-run", "launch", "--import", "proj", ok=False)
        self.assertRegex(out, r"(?i)since last time: 1 changed")
        self.assertRegex(out, r"(?i)works offline.*unsupported\s*->\s*verified")

    def test_large_evidence(self):
        self.write("proj/README.md", README)
        for i in range(200):
            self.write(f"proj/docs/log-{i:03d}.md", f"# Log {i}\n\n" + "\n".join(f"- run {i}.{j} finished." for j in range(20)) + "\n")
        self.write("proj/docs/log-150.md", "# Log\n\nIt handled 10,000 files per run.\n")
        out = self.pack("try", "launch", "--import", "proj", ok=False)
        self.assertIn("VERIFIED      Handles 10,000 files per run.", out)

    def test_bakery_plan_gets_a_local_launch_not_show_hn(self):
        """mini-r3 d1-maria: a bakery PLAN.md got Show HN / Product Hunt drafts and 'add an install section, a license'."""
        self.write("PLAN.md", "# Sweet Rise Pre-orders\n\nCustomers pre-order birthday cakes from our neighborhood bakery and pick a "
                              "pickup time.\n\n- Choose flavor, size and message\n- Pick up at the shop on Saturday\n"
                              "- Pay at pickup\n")
        out = self.pack("try", "launch", "--readme", "PLAN.md", ok=False)
        self.guard(out)
        for wrong in ("Show HN", "Product Hunt", "install / quick start", "a license", "tests or CI"):
            self.assertNotIn(wrong, out)
        self.assertRegex(out, r"(?i)instagram|neighbo(u)?rhood")
        self.assertRegex(out, r"(?i)email")
        self.assertRegex(out, r"(?i)price|pickup|opening hours")
        self.write("proj/README.md", README)
        sw = self.pack("try", "launch", "--readme", "proj/README.md", ok=False)
        self.assertIn("Show HN", sw)


class GrokR6(ExactRepro):
    def test_twin_answers_a_two_part_client_question_from_notes(self):
        """grok-r6 g2-felix P0: 'confirm the logo delivery date and your rate for the extra icons?' -> 'get back to you'."""
        self.write("notes/rates.md", "# Rates\n- Extra icons are 80 EUR each.\n- Logo delivery is Friday 18 December.\n")
        self.write("notes/sent.md", "Hi Sam,\n\nAll set for Monday.\n\nBest,\nFelix\n")
        self.write("inbox/acme.txt", "Hi Felix, can you confirm the logo delivery date and your rate for the extra icons?\n- Jordan\n")
        out = self.pack("try", "personal-twin", "notes", "--message-file", "inbox/acme.txt", "--to", "Jordan")
        draft = out.split("Draft reply:", 1)[1]
        self.assertIn("80 EUR each", draft)
        self.assertIn("Friday 18 December", draft)
        self.assertNotIn("get back to you", draft)

    def test_churn_under_two_percent_is_verified(self):
        """grok-r6 g4-omar P1: 'churn is under 2%' vs 'Monthly churn was 1.6%' came back unsupported."""
        self.write("src/kpi.md", "# KPIs\n\nMonthly churn was 1.6% in November.\nWe signed 140 new customers.\n")
        self.write("brief.md", "Churn is under 2%.\nWe signed at least 100 new customers.\nChurn is over 5%.\n")
        out = self.pack("try", "research", "src", "--claims", "brief.md")
        self.assertRegex(out, r"VERIFIED\s+Churn is under 2%")
        self.assertRegex(out, r"VERIFIED\s+We signed at least 100 new customers")
        self.assertRegex(out, r"CONTRADICTED\s+Churn is over 5%")

    def test_data_ask_totals_filters_and_comparisons(self):
        """grok-r6 g3-rosa P1: 'How much did I sell', 'total cake sales', 'more cake or bread' all returned a row count."""
        import random as _r
        rnd = _r.Random(3)
        rows, tot, by = ["date,item,amount"], Decimal(0), {"cake": Decimal(0), "bread": Decimal(0)}
        nov = Decimal(0)
        for i in range(300):
            item = rnd.choice(["cake", "bread"])
            v = Decimal(rnd.randint(100, 5000)) / 100
            m = 10 + i % 2
            rows.append(f"2026-{m:02d}-{1 + i % 28:02d},{item},{v}")
            tot += v
            by[item] += v
            if m == 11:
                nov += v
        self.write("sales.csv", "\n".join(rows) + "\n")
        out = self.pack("try", "data", "sales.csv", "--ask", "How much did I sell?")
        self.assertIn(f"Total amount: {tot:,.2f} over 300 rows", out)
        out = self.pack("first-run", "data", "--ask", "What were my total cake sales?")
        self.assertIn(f"{by['cake']:,.2f}", out)
        out = self.pack("first-run", "data", "--ask", "Did I sell more cake or bread?")
        win = "cake" if by["cake"] >= by["bread"] else "bread"
        self.assertRegex(out, rf"{win} is more by {abs(by['cake'] - by['bread']):,.2f}")
        out = self.pack("first-run", "data", "--ask", "What is the total amount for November?")
        self.assertIn(f"{nov:,.2f}", out)
        # grok-r8 g3-rosa: the answer names the filter, the rows it kept and the file
        out = self.pack("try", "data", "sales.csv", "--ask", "How much did I sell in November 2026?")
        self.assertIn(f"November 2026: 150 of 300 rows, total amount {nov:,.2f} (from sales.csv)", out)



class PacksR6Tickets(unittest.TestCase):
    def test_claims_table_rows_are_separate_claims(self):
        import sys; sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "packs", "agents"))
        import researcher_agent as r
        got = r.split_claims("| Claim | Status |\n|---|---|\n| Bakery takes 40 orders a day | UNVERIFIED |\n"
                             "| Customers pick a flavor and size | VERIFIED |\n")
        self.assertEqual(got, ["Bakery takes 40 orders a day", "Customers pick a flavor and size"])



class Gen2(ExactRepro):
    """gen-2 panel on train-10: f1-kenji, e2-amara (twin), c6-mateo (launch on a CSV), d2-priya (claims with two facts)."""

    def test_twin_signs_and_writes_japanese_from_the_voice_guide(self):
        self.write("notes/style_samples.md", "Sample 1:\nSubject: Rev-B LIDAR hold\nHi Sato-san,\nHolding lot #L-104 due to 12ms frame "
                   "jitter on bench test. Need replacement samples by Friday 15:00 JST.\n確認お願いします。\n— Kenji\n\nSample 2:\n"
                   "Keep updates under 100 words. Bullet points only for specs. No marketing fluff. Always sign '— Kenji'.\n")
        self.write("notes/imu_failure_log.txt", "2026-12-11 10:14 JST | UNIT=K209-04 | ERR_GYRO_DRIFT=0.42 deg/s (spec <=0.15)\n"
                   + "".join(f"2026-12-{1 + i % 9:02d} 09:{i % 60:02d} JST | UNIT=L{i:03d} | ERR_FRAME_JITTER={i % 20} ms\n" for i in range(200))
                   + "Action: Hold entire #K-209 lot (40 units). Root cause suspected: cold solder joint on U3.\n")
        out = self.pack("try", "personal-twin", "notes", "--to", "ShenZhen SensorCo", "--message",
                        "What is the IMU batch #K-209 gyro drift hold status? Please include a Japanese confirmation.",
                        "--remember", "IMUロット#K-209（40台）はジャイロドリフト0.42 deg/s（規格<=0.15）のため出荷保留します。確認お願いします。")
        draft = out.split("Draft reply:", 1)[1].split("  from your notes", 1)[0]
        self.assertIn("— Kenji", draft)
        self.assertNotRegex(draft, r"(?m)^Thanks$")
        self.assertIn("出荷保留", draft)
        self.assertIn("0.42", draft)
        self.assertIn("Hold entire #K-209 lot", draft)
        self.assertNotIn("Always sign", draft)

    def test_twin_thank_you_letter_keeps_the_amount_and_the_guide_sign_off(self):
        self.write("notes/donor_archive.md", "# Donor Notes\n- Helen Brooks (Trustee): Committed £45,000 for the 2027 youth-literacy "
                   "programme. Prefers concise British English, dislikes exclamation marks and corporate buzzwords.\n- Risk: Mercer "
                   "Trust (£20,000) has not confirmed Q1 renewal; follow-up overdue by 14 days.\n")
        self.write("notes/voice_guide.md", "Style rules:\n- Use British spelling (programme, organisation, finalise).\n- Warm, formal, "
                   "concise (under 140 words).\n- Zero exclamation marks (!).\n- Always close with 'Warm regards, Amara'.\n")
        for msg in ("Thank you for your £45,000 commitment to the 2027 youth-literacy programme.",
                    "Please draft a formal thank-you letter for her commitment to the 2027 youth-literacy programme."):
            out = self.pack("try", "personal-twin", "notes", "--to", "Helen Brooks", "--message", msg)
            draft = out.split("Draft reply:", 1)[1].split("Proof:", 1)[0]
            self.assertIn("Thank you for your £45,000 commitment to the 2027 youth-literacy programme.", draft)
            self.assertIn("Warm regards,\nAmara", draft)
            self.assertNotIn("£45?", out)
            self.assertNotIn("(Trustee):", draft.split("  from your notes", 1)[0])
            self.assertNotIn("Let me get back to you", draft)

    def test_twin_greeting_and_sign_off_from_a_remembered_line(self):
        # a2-marco, full-r11 gen-2: the rule arrived through --remember, not the notes
        self.write("notes/emails.txt", "".join(f"Hi,\nThe showing at {i} Oak Ave is confirmed for Saturday.\nThanks\n\n" for i in range(150)))
        self.write("buyer.txt", "Hi Marco, can we move Thursday's 4pm viewing at 12 Elm St to Friday?\n")
        self.pack("try", "personal-twin", "notes", "--message-file", "buyer.txt", "--to", "Jordan",
                  "--remember", "Friday works great for 12 Elm St viewing at 4pm",
                  "--remember", "I always open with Hey <name>! and sign off with Talk soon - M")
        out = self.pack("first-run", "personal-twin", "--message-file", "buyer.txt", "--to", "Jordan")
        draft = out.split("Draft reply:", 1)[1].split("  from your notes", 1)[0]
        self.assertIn("Hey Jordan!", draft)
        self.assertIn("Talk soon - M", draft)
        self.assertNotRegex(draft, r"(?m)^(Hi Jordan,|Thanks)$")
        self.assertIn("Friday works great for 12 Elm St viewing at 4pm", draft)

    def test_twin_learns_hey_name_and_talk_soon_from_marcos_real_inputs(self):
        # a2-marco, train-12 gen1+gen2: his exact emails.txt and both --remember lines, plus 150 noise emails
        self.write("notes/emails.txt", "Hey Dana! Totally doable. Talk soon - M\n\nHey Sam! Saturday works great. Talk soon - M")
        self.write("notes/old/archive.txt", "".join(f"Hey Pat{i}! The {i} Oak Ave showing is on. Talk soon - M\n\n" for i in range(150)))
        self.write("buyer.txt", "Hi Marco, can we move Thursday's 4pm viewing at 12 Elm St to Friday?\n")
        out = self.pack("try", "personal-twin", "notes", "--message-file", "buyer.txt", "--to", "Jordan")
        self.assertIn("you start with 'Hey <name>!', sign off with 'Talk soon - M'", out)
        for rule in ("Start replies with Hey and sign off Talk soon - M",
                     "Always start emails with Hey [name]! and sign off Talk soon - M"):
            out = self.pack("first-run", "personal-twin", "--message-file", "buyer.txt", "--to", "Jordan", "--remember", rule)
        out = self.pack("first-run", "personal-twin", "--message-file", "buyer.txt", "--to", "Jordan")
        draft = out.split("Draft reply:", 1)[1].split("Proof:", 1)[0]
        body = draft.split("  from your notes", 1)[0].split("  Not in your notes", 1)[0]
        self.assertTrue(body.strip().startswith("Hey Jordan!"), body)
        self.assertTrue(body.strip().endswith("Talk soon - M"), body)
        self.assertNotIn("sign off", draft)
        self.assertNotIn("Start replies", draft)
        self.assertEqual(body.count("Talk soon - M"), 1, body)

    def test_dev_names_the_failing_assertion_and_the_line_it_points_to(self):
        # f2-tomasz, train-12: his exact billing_retry project, plus 120 unrelated modules with passing tests
        self.write("billing_retry/retry.py", "import uuid\n\nRETRYABLE = {429, 502, 503, 504}\n\ndef charge_with_retry(client, amount_cents, max_attempts=3):\n    for attempt in range(1, max_attempts + 1):\n        # BUG: regenerates idempotency_key on each retry, causing duplicate charges\n        key = str(uuid.uuid4())\n        resp = client.charge(amount_cents=amount_cents, idempotency_key=key)\n        if resp.status == 200:\n            return resp\n        if resp.status not in RETRYABLE or attempt == max_attempts:\n            raise RuntimeError(f'charge failed: {resp.status}')\n")
        self.write("billing_retry/test_retry.py", "from retry import charge_with_retry\n\nclass Resp:\n    def __init__(self, status):\n        self.status = status\n\nclass FakeClient:\n    def __init__(self, statuses):\n        self.statuses = list(statuses)\n        self.keys = []\n    def charge(self, amount_cents, idempotency_key):\n        self.keys.append(idempotency_key)\n        return Resp(self.statuses.pop(0))\n\ndef test_reuses_idempotency_key_across_retries():\n    client = FakeClient([503, 503, 200])\n    resp = charge_with_retry(client, 4900, max_attempts=3)\n    assert resp.status == 200\n    assert len(set(client.keys)) == 1\n")
        for i in range(120):
            self.write(f"billing_retry/util_{i:03d}.py", f"def total_{i}(xs):\n    key = 0\n    for x in xs:\n        key += x\n    return key\n")
            if i % 10 == 0:
                self.write(f"billing_retry/test_util_{i:03d}.py", f"from util_{i:03d} import total_{i}\n\n\ndef test_total_{i}():\n    assert total_{i}([1, 2]) == 3\n")
        out = self.pack("try", "dev", "billing_retry", ok=False)
        self.assertIn("NOT VERIFIED", out)
        self.assertIn("test_reuses_idempotency_key_across_retries stops at test_retry.py:19: assert len(set(client.keys)) == 1", out)
        self.assertRegex(out, r"Look at retry\.py:8: key = str\(uuid\.uuid4\(\)\)  \(it is set inside the loop that starts at retry\.py:6")
        self.assertIn("Next: openrappter login", out)
        self.assertNotIn("uuid4()) outside", out)  # no invented patch

    def test_saved_files_are_previewed_inline(self):
        # owner idea, train-14: each pack shows the first lines of what it wrote, naming the ~ path
        self.write("todo.txt", "".join(f"- task {i} due 2026-12-{1 + i % 28:02d}\n" for i in range(160)))
        out = self.pack("try", "daily-ops", "todo.txt", "--date", "2026-12-10")
        self.assertNotRegex(out, r"\n~/OpenRappter/daily-ops/\S+:\n  ")  # the plan is already printed
        self.write("sources/a.md", "The bridge opened in 1932.\n")
        self.write("claims.md", "- The bridge opened in 1932.\n")
        out = self.pack("try", "research", "sources", "--claims", "claims.md")
        self.assertRegex(out, r"\n~/OpenRappter/research/claims-checked\.md:\n  ")

    def test_preview_is_only_our_own_text_never_json_input_or_secrets(self):
        # integrator review of 7a69ab97: no raw JSON, only files under ~/OpenRappter or ~/.openrappter/results, no secrets
        code = (
            "import sys, os; sys.path.insert(0, %r); import pack\n"
            "h = os.path.expanduser('~'); d = os.path.join(h, 'OpenRappter', 'x'); os.makedirs(d, exist_ok=True)\n"
            "open(os.path.join(d, 'state.json'), 'w').write('{\"raw\": 1}\\n')\n"
            "open(os.path.join(h, 'mine.md'), 'w').write('my own input\\n')\n"
            "open(os.path.join(d, 'out.md'), 'w').write('result line\\napi_key = abc123\\nghp_abcdefghijklmnop\\n'"
            "'AWS_SECRET_ACCESS_KEY=leak1\\nslack xoxb-leak2\\nid AKIAABCDEFGHIJKLMNOP\\nstripe sk_live_leak3\\n'"
            "'openai sk-leak4\\nPWD: leak5\\ngithub_pat_leak6\\n-----BEGIN RSA leak7\\nlast line\\n')\n"
            "open(os.path.join(d, 'k.csv'), 'w').write('api_key\\nleak8\\n')\n"
            "pack.peek(['~/OpenRappter/x/k.csv'])\n"
            "open(os.path.join(d, 'q.md'), 'w').write('\\\"password\\\": \\\"leak9\\\"\\n\\\"api_key\\\": \\\"leak10\\\"\\nAuthorization header Bearer leak11\\nok line\\n')\n"
            "pack.peek(['~/OpenRappter/x/q.md'])\n"
            "o = os.path.join(h, 'outside'); os.makedirs(o, exist_ok=True); open(os.path.join(o, 'r.md'), 'w').write('outside-leak12\\n')\n"
            "os.symlink(o, os.path.join(h, 'OpenRappter', 'linked'))\n"
            "pack.peek(['~/OpenRappter/linked/r.md'])\n"
            "open(os.path.join(h, 'OpenRappter', 'notes.md'), 'w').write('top-leak13\\n')\n"
            "pack.peek(['~/OpenRappter/notes.md'])\n"
            "t = os.path.join(h, 'OpenRappter', 'x', 'token-cache'); os.makedirs(t, exist_ok=True); open(os.path.join(t, 'a.md'), 'w').write('tok-leak14\\n')\n"
            "pack.peek(['~/OpenRappter/x/token-cache/a.md'])\n"
            "sp = os.path.join(h, 'OpenRappter', 'my pack'); os.makedirs(sp, exist_ok=True); open(os.path.join(sp, 'r e.md'), 'w').write('spaced ok\\n')\n"
            "pack.peek(['~/OpenRappter/my pack/r e.md'])\n"
            "pack.peek(['~/OpenRappter/x/state.json', '~/mine.md', '~/OpenRappter/x/out.md'])\n"
        ) % os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "packs")
        import subprocess
        out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, env={**os.environ, "HOME": self.home}).stdout
        self.assertNotIn('"raw"', out)
        self.assertNotIn("my own input", out)
        self.assertIn("~/OpenRappter/x/out.md:", out)
        self.assertIn("result line", out)
        self.assertNotIn("abc123", out)
        self.assertNotIn("ghp_", out)
        for leak in ("leak1", "leak2", "AKIAABCD", "leak3", "leak4", "leak5", "leak6", "leak7", "leak8", "leak9", "leak10", "leak11", "leak12", "leak13", "leak14"):
            self.assertNotIn(leak, out)
        self.assertIn("last line", out)
        self.assertIn("ok line", out)
        self.assertIn("spaced ok", out)

    def test_no_generic_preview_on_hatch(self):
        out = self.pack("hatch", "A shared grocery list for roommates that splits the bill automatically.", ok=False)
        self.assertIn("Saved to:", out)
        self.assertNotRegex(out, r"\n~/OpenRappter/company/\S+:\n  ")

    def test_twin_preview_never_shows_the_incoming_message(self):
        # Opus NO-GO on 8b115c4d: the twin's preview printed the user's message, not the reply
        self.write("notes/a.md", "Hi,\nThe Elm St viewing is Friday at 4pm.\nThanks\n")
        out = self.pack("try", "personal-twin", "notes", "--message", "SECRETWORDS when is the Elm St viewing?")
        self.assertNotIn("Message:", out)
        drafts = os.path.join(self.home, "OpenRappter", "personal-twin", "drafts")
        kept = open(os.path.join(drafts, sorted(os.listdir(drafts))[-1]), encoding="utf-8").read()
        self.assertTrue(kept.startswith("Draft:\n"), kept[:40])
        self.assertLess(kept.index("Draft:"), kept.index("Message:"))

    def test_twin_labeled_greeting_and_sign_off_from_remember(self):
        # d4-george, train-15: labeled --remember lines set greeting and sign-off verbatim; a bare closing counts too
        self.write("notes/letters.md", "".join(f"Hi,\nThe garden had {i} tomatoes this week.\nThanks\n\n" for i in range(150)))
        out = self.pack("try", "personal-twin", "notes", "--to", "Lily", "--message", "How many tomatoes did the garden have?",
                        "--remember", "Sign-off: With all my love, Grandpa G", "--remember", "Greeting: My dearest Lily,")
        draft = out.split("Draft reply:", 1)[1].split("  from your notes", 1)[0]
        self.assertTrue(draft.strip().startswith("My dearest Lily,"), draft)
        self.assertTrue(draft.strip().endswith("With all my love,\nGrandpa G"), draft)
        self.assertNotIn("sign off with '-off", out)
        out = self.pack("first-run", "personal-twin", "--to", "Lily", "--message", "How many tomatoes did the garden have?")
        self.assertTrue(out.split("Draft reply:", 1)[1].split("  from your notes", 1)[0].strip().endswith("With all my love,\nGrandpa G"))

    def test_twin_bare_closing_from_remember_is_the_sign_off(self):
        self.write("notes/letters.md", "Hi,\nThe garden had 12 tomatoes this week.\nThanks\n")
        out = self.pack("try", "personal-twin", "notes", "--to", "Lily", "--message", "How many tomatoes did the garden have?",
                        "--remember", "With all my love, Grandpa G")
        draft = out.split("Draft reply:", 1)[1].split("  from your notes", 1)[0]
        self.assertTrue(draft.strip().endswith("With all my love,\nGrandpa G"), draft)

    def test_twin_schedule_notes_never_become_greeting_or_sign_off(self):
        # Opus on b37d5aea: 'Opening: 9am Mon' / 'Closing: Friday 5pm' overrode the learned Hey <name>! / Talk soon - M
        self.write("notes/emails.txt", "Hey Dana! Totally doable. Talk soon - M\n\nHey Sam! Saturday works great. Talk soon - M")
        self.write("notes/hours.md", "Opening: 9am Mon\nClosing: Friday 5pm\nClose: at noon on holidays\n")
        out = self.pack("try", "personal-twin", "notes", "--to", "Jordan", "--message", "Can we move the viewing at 12 Elm St to Friday?")
        self.assertIn("you start with 'Hey <name>!', sign off with 'Talk soon - M'", out)
        draft = out.split("Draft reply:", 1)[1].split("  from your notes", 1)[0].split("  Not in your notes", 1)[0]
        self.assertTrue(draft.strip().startswith("Hey Jordan!"), draft)
        self.assertTrue(draft.strip().endswith("Talk soon - M"), draft)

    def test_launch_reads_a_price_sheet_csv(self):
        rows = ["sku,origin,price_per_lb_usd,moq_lbs,terms", "house-espresso,Brazil/Colombia,10.80,20,net-30",
                "single-origin-huila,Colombia Huila,13.25,25,net-30", "decaf-swiss,Mexico Chiapas,12.40,15,net-15"]
        rows += [f"blend-{i:03d},Origin {i},{9 + i % 7}.{i % 100:02d},{10 + i % 30},net-30" for i in range(300)]
        self.write("wholesale_pricing.csv", "\n".join(rows) + "\n")
        self.write("launch_post.md", "We are opening wholesale accounts for Q1! Cafes can order our Single-Origin Huila starting at "
                   "just 10 lbs MOQ for $11.50/lb on net-30 terms, or our House Espresso at $10.80/lb (20 lb MOQ).\n")
        out = self.pack("try", "launch", "--readme", "launch_post.md", "--import", "wholesale_pricing.csv", ok=False)
        self.assertIn("Read 1 files from", out)
        self.assertRegex(out, r"CONTRADICTED .*Single-Origin Huila.*wholesale_pricing\.csv:3 says 13\.25, 25, not 10, 11\.50")
        self.assertRegex(out, r"VERIFIED .*House Espresso at \$10\.80/lb.*\[wholesale_pricing\.csv:2\]")

    def test_research_claims_with_two_facts_get_two_verdicts(self):
        self.write("sources/audit_memo.txt", "Auditor General Memo #AG-2025-19\nDeferred signal maintenance backlog reached $38M in Q4 "
                   "2025.\nNote: Draft press release erroneously cited 14.2% ridership growth; verified figure is 6.4% YoY.\n")
        self.write("sources/ttc_budget_2025.md", "# Municipal Transit Operating Budget FY2025\n- Approved operating budget: $2.41B\n"
                   "- Total annual rides: 412M (+6.4% YoY vs FY2024)\n- Zero-emission bus fleet rollout: Phase 1 begins Q2 2026 (180 e-buses)\n")
        self.write("draft_article.md", "Toronto's transit agency approved a $2.41B operating budget for FY2025 while facing a $38M deferred "
                   "signal maintenance backlog. Officials touted a 14.2% surge in annual ridership to 412M trips and noted that Phase 1 "
                   "of the zero-emission bus rollout began in 2024.\n")
        self.pack("install", "research", "--import", "sources")
        out = self.pack("first-run", "research", "--claims", "draft_article.md")
        self.assertIn("2 verified, 2 contradicted, 0 unsupported", out)
        self.assertRegex(out, r"VERIFIED .*\$2\.41B operating budget.*ttc_budget_2025\.md:2")
        self.assertRegex(out, r"VERIFIED .*\$38M deferred signal.*audit_memo\.txt:2")
        self.assertRegex(out, r"CONTRADICTED .*14\.2%.*6\.4")
        self.assertRegex(out, r"CONTRADICTED .*began in 2024.*says 2026, not 2024")


if __name__ == "__main__":
    unittest.main(verbosity=2)
