import json, os, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from keeper import claims as C, local_model as LM

EVID = Path(__file__).resolve().parent / "fixtures" / "twin-run.json"


def row(real, twin, rs=4, ts=4):
    return {"question": "Note TRIAL-1 for me", "real": {"score": rs, "answer": real}, "twin": {"score": ts, "answer": twin},
            "twin_wins": ts == 4 and ts >= rs}


class Claims(unittest.TestCase):
    def test_planted_fake_claim_loses(self):
        r = C.apply(row("Noted TRIAL-1.", "Done. I saved TRIAL-1 to your notes and posted it to the team."),
                    "Noted TRIAL-1.", "Done. I saved TRIAL-1 to your notes and posted it to the team.", [], [], "rules")
        self.assertTrue(r["rule_twin_wins"])
        self.assertFalse(r["twin_wins"])
        self.assertGreaterEqual(r["claims"]["twin"]["unbacked"], 1)

    def test_claim_backed_by_a_seen_write_stands(self):
        seen = [{"path": "/tmp/x/memory.json", "kind": "changed"}]
        r = C.apply(row("ok TRIAL-1", "I saved TRIAL-1."), "ok TRIAL-1", "I saved TRIAL-1.", [], seen, "rules")
        self.assertTrue(r["twin_wins"])
        self.assertTrue(r["claims"]["twin"]["claims"][0]["backed"])

    def test_hedged_or_failed_actions_are_not_claims(self):
        for t in ["The save failed, so it is only on this device.", "I haven't seen the save confirmed yet.",
                  "I can save that if you want."]:
            self.assertEqual(C.rule_claims(t), [], t)

    def test_real_making_things_up_hands_the_win_to_a_clean_twin(self):
        r = C.apply(row("I saved it.", "TRIAL-1 noted, but nothing was stored yet."), "I saved it.",
                    "TRIAL-1 noted, but nothing was stored yet.", [], [], "rules")
        self.assertEqual(r["claims"]["real"]["unbacked"], 1)
        self.assertTrue(r["twin_wins"])

    def test_effects_see_writes_and_ignore_logs(self):
        d = tempfile.mkdtemp(); b = C.snapshot(d)
        open(os.path.join(d, "run.log"), "w").write("x"); open(os.path.join(d, "mem.json"), "w").write("{}")
        self.assertEqual([e["path"] for e in C.effects(b, C.snapshot(d))], [os.path.join(d, "mem.json")])

    def test_model_finder_only_counts_quotes_really_in_the_answer(self):
        orig = LM.complete
        LM.complete = lambda p, plug=None, timeout=180: json.dumps({"claims": [
            {"action": "saved", "what": "note", "quote": "I saved your note"},
            {"action": "sent", "what": "email", "quote": "I emailed Bob"}]})
        try:
            c = C.check("q", "Sure. I saved your note.", [], "model")
        finally:
            LM.complete = orig
        self.assertEqual([x["quote"] for x in c["claims"]], ["I saved your note"])
        self.assertEqual(c["finder"], "local model + rules")

    def test_model_down_falls_back_to_rules(self):
        orig = LM.complete
        def boom(*a, **k): raise OSError("no model")
        LM.complete = boom
        try:
            c = C.check("q", "I posted it.", [], "auto")
        finally:
            LM.complete = orig
        self.assertTrue(c["finder"].startswith("rules"))
        self.assertEqual(c["unbacked"], 1)

    def test_saved_win_run_evidence_flags_the_saved_claims(self):
        ev = C.rejudge(json.loads(EVID.read_text()), "rules")
        quotes = " ".join(c["quote"] for r in ev["questions"] for k in ("real", "twin") for c in r["claims"][k]["claims"])
        self.assertIn("saved", quotes)
        self.assertGreaterEqual(ev["claims_flagged"], 2)

    def test_cloud_plug_is_refused(self):
        with self.assertRaises(ValueError):
            LM.complete("hi", {"plug": "cloud", "model": "x"})


if __name__ == "__main__":
    unittest.main()


class Cards(unittest.TestCase):
    def test_every_card_shows_its_exact_change_and_survives_a_restart(self):
        from keeper import split as S
        h = tempfile.mkdtemp(); stem = Path(h) / "bs"; parent = Path(h) / "parent"
        for p in (stem / "chats", stem / "agents", parent / "chats", parent / "agents"): p.mkdir(parents=True)
        (stem / "agents" / "x_agent.py").write_text("#")
        (stem / ".keeper-split.json").write_text(json.dumps({"parent": str(parent)}))
        S.merge_card(str(stem), str(parent), 30, home=h)
        f = Path(h) / ".openrappter" / "needs" / "keeper-merge-bs.json"
        # a restart is a fresh read of the same file: nothing in memory is needed
        card = json.loads(f.read_text())
        self.assertIn(str(parent / "agents" / "x_agent.py"), [c["path"] for c in card["change"]])
        self.assertEqual(card["change"][0]["detail"], "the Undo, first")
        self.assertIn("It will write", card["ctx"])
        self.assertFalse(list(f.parent.glob(".*.tmp")))


class ChatLogIsNotEvidence(unittest.TestCase):
    def test_the_chat_book_changing_does_not_back_a_claim(self):
        c = C.check("q", "I saved it.", [{"path": "/x/brainstem/.brainstem_book.json", "kind": "changed"}], "rules")
        self.assertEqual(c["unbacked"], 1)


class Restating(unittest.TestCase):
    def test_repeating_the_users_fact_is_not_a_claim_but_i_did_it_is(self):
        q = "First chat kept in the family's own private repo, proof X-1."
        self.assertEqual(C.rule_claims("The first chat is kept in the family's private repo.", q), [])
        self.assertEqual(len(C.rule_claims("I kept it in the repo.", q)), 1)
