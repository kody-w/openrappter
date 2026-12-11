"""Exams for the Company Pack's red-team counter-moves: claims ledger with visible refusals, the done-gate
(links, tests, files), the budget cap with a hard stop, drafts-only outbound with regulated-claim flags,
and the weekly board report. HOME is redirected to a scratch folder inside the repo.
  python3 tests/company_test.py
"""
import contextlib
import functools
import http.server
import io
import json
import os
import shutil
import sys
import threading
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from packs_test import SCRATCH, Scratch, run, pack  # noqa: E402
import claims_ledger_agent, verifier_agent, outbound_guard_agent, board_report_agent  # noqa: E401,E402


def hatch(*argv):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = pack.main(["hatch", *argv])
    return code, out.getvalue()


class Company(Scratch):
    def root(self):
        return os.path.join(self.dir, ".openrappter", "synapse")

    def result(self):
        return json.load(open(os.path.join(self.root(), "packs", "company.first-run.json")))

    def events(self):
        return [json.loads(l) for l in open(os.path.join(self.root(), "synapse", "synapse.log"))]

    def test_ledger_shows_every_refusal_and_never_says_zero_lies(self):
        h = self.dir
        r = run(claims_ledger_agent.ClaimsLedgerAgent(), action="add", run_id="r1", home=h, entries=[
            {"kind": "claim", "claim": "10k users", "ok": False, "why": "number unsupported"},
            {"kind": "tests", "claim": "tests pass", "ok": True, "evidence": "exit 0"}])
        self.assertEqual(r["rejected"], ["REJECTED: number unsupported"])
        c = run(claims_ledger_agent.ClaimsLedgerAgent(), action="close", run_id="r1", home=h, out_dir=os.path.join(h, "out"))
        self.assertEqual(c["summary"], "2 checked / 1 rejected")
        md = open(os.path.join(h, "out", "LEDGER.md")).read()
        self.assertIn("| 10k users | REJECTED: number unsupported |", md)
        run(claims_ledger_agent.ClaimsLedgerAgent(), action="add", run_id="r2", home=h,
            entries=[{"claim": "tests pass", "ok": True}])
        c2 = run(claims_ledger_agent.ClaimsLedgerAgent(), action="close", run_id="r2", home=h, out_dir=os.path.join(h, "o2"))
        self.assertEqual(c2["summary"], "1 checked / 0 rejected")
        self.assertNotIn("lies", open(os.path.join(h, "o2", "LEDGER.md")).read().lower())

    def test_verifier_blocks_done_on_404_missing_file_and_failing_tests(self):
        site = os.path.join(self.dir, "site")
        os.makedirs(site)
        open(os.path.join(site, "ok.html"), "w").write("ok")
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=site))
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            base = f"http://127.0.0.1:{srv.server_port}"
            ws = os.path.join(self.dir, "ws")
            os.makedirs(ws)
            open(os.path.join(ws, "README.md"), "w").write(f"Live at {base}/ok.html and docs at {base}/missing.html.\n")
            open(os.path.join(ws, "test_x.py"), "w").write("import unittest\nclass T(unittest.TestCase):\n    def test_a(self):\n        pass\n")
            v = run(verifier_agent.VerifierAgent(), workspace=ws, expect=["README.md"], scan=["README.md"])
            self.assertFalse(v["done"])
            self.assertEqual(v["rejected"], ["REJECTED: link 404"])
            self.assertTrue(any(c["kind"] == "link" and c["ok"] and c["evidence"] == "HTTP 200" for c in v["checks"]))
            open(os.path.join(ws, "README.md"), "w").write(f"Live at {base}/ok.html\n")
            self.assertTrue(run(verifier_agent.VerifierAgent(), workspace=ws, expect=["README.md"], scan=["README.md"])["done"])
            open(os.path.join(ws, "test_x.py"), "a").write("    def test_b(self):\n        self.fail()\n")
            v = run(verifier_agent.VerifierAgent(), workspace=ws, expect=["README.md", "app.py"])
            self.assertEqual(v["rejected"], ["REJECTED: file missing: app.py", "REJECTED: tests fail (exit 1)"])
        finally:
            srv.shutdown()
            srv.server_close()

    def test_hatch_ships_a_ledger_with_visible_refusals(self):
        code, out = hatch("A tool library for neighbors that tracks who borrowed what.")
        self.assertEqual(code, 0)
        res = self.result()
        self.assertEqual(res["detail"]["status"], "done")
        self.assertEqual(res["detail"]["ledger_summary"], f"{res['detail']['ledger']['checked']} checked / 1 rejected")
        self.assertLess(res["time_to_first_prototype_s"], res["time_to_wow_s"])
        self.assertIn("REJECTED: claim unsupported (no source line says this): ToolLibrary tracks who borrowed what.", out)
        company = os.path.join(self.root(), "homes", res["rooms"]["founder"], "company")
        self.assertIn("REJECTED: claim unsupported", open(os.path.join(company, "LEDGER.md")).read())
        for f in ["CLAIMS.md", "PLAN.md", "outbox/hn.md"]:
            self.assertIn("Claims ledger (run " + res["detail"]["run_id"], open(os.path.join(company, f)).read())
        rejected = [e for e in self.events() if e["event"] == "rejected"]
        self.assertEqual([e["claim"] for e in rejected], ["ToolLibrary tracks who borrowed what."])
        book = json.load(open(os.path.join(self.root(), "synapse", "books", res["rooms"]["checker"] + ".json")))
        self.assertTrue(any(b["type"] == "rejected" and b["data"]["said"].startswith("REJECTED: ") for b in book))
        self.assertTrue(any(e["event"] == "cost.meter" for e in self.events()))

    def test_regulated_pitch_is_flagged_and_drafts_are_labelled_never_sent(self):
        code, out = hatch("A meal planner for busy parents that cures anxiety and lets you earn $500 per month.")
        res = self.result()
        company = os.path.join(self.root(), "homes", res["rooms"]["founder"], "company")
        ledger = open(os.path.join(company, "LEDGER.md")).read()
        for why in ['regulated claim (health): "cures"', 'regulated claim (earnings): "earn $500"', "number unsupported"]:
            self.assertIn("REJECTED: " + why, ledger)
        for n in os.listdir(os.path.join(company, "outbox")):
            self.assertIn(outbound_guard_agent.LABEL, open(os.path.join(company, "outbox", n)).read())
        self.assertEqual(run(outbound_guard_agent.OutboundGuardAgent(), action="send", to="investor@example.com")["sent"], False)
        flags = run(outbound_guard_agent.OutboundGuardAgent(), action="flag", text="Guaranteed returns, the #1 app. Lose 10 lbs.")["flags"]
        self.assertEqual({f["kind"] for f in flags}, {"finance", "superlative", "health"})
        self.assertEqual(run(outbound_guard_agent.OutboundGuardAgent(), action="flag", text="Track your tools with friends.")["flags"], [])

    def test_founder_twin_never_sends(self):
        p = pack.Pack(self.root(), "company").installed()
        r = p.call("founder", "founder_agent.py", "tried to email an investor", action="email", to="vc@example.com")
        self.assertFalse(r["sent"])
        self.assertTrue(r["rejected"].startswith("REJECTED: outbound email blocked (Founder is internal only"))
        self.assertEqual([e["claim"] for e in self.events() if e["event"] == "rejected"], ["vc@example.com"])

    def test_budget_cap_hard_stops_with_a_summary(self):
        code, out = hatch("A tool library for neighbors.", "--budget-usd", "0.10", "--cost-per-call", "0.02")
        self.assertEqual(code, 1)
        self.assertIn("HARD STOP: budget cap $0.10 reached", out)
        res = self.result()
        self.assertFalse(res["wow"])
        self.assertTrue(res["detail"]["status"].startswith("stopped: budget cap $0.10"))
        self.assertLessEqual(res["spend"]["usd"], 0.10)
        ledger = open(os.path.join(self.root(), "homes", res["rooms"]["founder"], "company", "LEDGER.md")).read()
        self.assertIn("Status: stopped: budget cap $0.10", ledger)
        self.assertIn("Spend: $0.10 of $0.10 cap", ledger)
        self.assertTrue(any(e["event"] == "budget.stopped" for e in self.events()))
        self.assertEqual(pack.manifest("company")["first_run"]["budget_usd"], 2.0)

    def test_board_report_from_the_ledgers(self):
        hatch("A tool library for neighbors that tracks who borrowed what.")
        hatch("A meal planner for busy parents that cures anxiety.")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(pack.main(["board"]), 0)
        md = out.getvalue()
        real, refused, nxt = (md.split("## ")[i] for i in (1, 2, 3))
        self.assertIn("The prototype passes its tests", real)
        self.assertIn("REJECTED: claim unsupported (no source line says this): ToolLibrary tracks who borrowed what.", refused)
        self.assertIn('REJECTED: regulated claim (health): "cures"', refused)
        self.assertIn("Ask the founder: Who will pay for it, and how much?", nxt)
        self.assertIn("2 runs,", md)
        runs = os.path.join(self.root(), "homes", self.result()["rooms"]["checker"], "memory", "runs")
        self.assertEqual(board_report_agent.report(runs, today="2030-01-01")["runs"], 0)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


if __name__ == "__main__":
    try:
        unittest.main()
    finally:
        shutil.rmtree(SCRATCH, ignore_errors=True)
