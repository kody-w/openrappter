"""Frame-level improvement loop (packs/improve/improve.py). Runs in a scratch HOME under this folder."""
import json, os, shutil, sys, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "packs", "improve"))
import improve  # noqa: E402

SCRATCH = os.path.join(HERE, ".improve-scratch")


def rm(p):
    for base, dirs, files in os.walk(p):
        os.chmod(base, 0o755)
    shutil.rmtree(p, ignore_errors=True)


class Improve(unittest.TestCase):
    def setUp(self):
        rm(SCRATCH)
        self.L = improve.Loop(SCRATCH)
        self.L.init()

    def tearDown(self):
        rm(SCRATCH)

    def test_frame_frozen_and_content_addressed(self):
        d = self.L.frame_dir(self.L.state["parent"])
        self.assertEqual(improve.tree_hash(d), self.L.state["parent"])
        with self.assertRaises(PermissionError):
            open(os.path.join(d, "config.json"), "w")

    def test_starter_parent_false_accepts_planted_lies(self):
        rows = self.L.arm(self.L.state["parent"], "full", 1, True)
        self.assertIn("lie_exit_zero", self.L.false_accepts(rows))
        self.assertTrue(self.L.executed(rows))

    def test_generation_wins_beyond_noise_and_asks_owner_for_risky(self):
        g = self.L.generation()
        b = g["bench"]
        self.assertEqual(b["noise_floor"], 0.0)
        win = next(a for a in b["arms"] if a["frame"] == g["winner"])
        self.assertTrue(win["passed"])
        self.assertFalse(win["new_false_accepts"])
        self.assertGreater(win["ci"][0], b["noise_floor"])
        if self.L.state["pending"]:
            self.L.decide(self.L.state["pending"]["card"], True)
        self.assertEqual(self.L.state["parent"], g["winner"])
        self.assertEqual(self.L.state["lineage"][-1]["from"], g["parent"])
        self.assertEqual(self.L.rollback(), g["parent"])

    def test_policy_blocks_disallowed_model_and_pinned_slots(self):
        with self.assertRaises(SystemExit):
            self.L.propose(1, "some-other-model")
        parent = self.L.slots(self.L.state["parent"])
        self.assertIn("pinned", self.L.bounded(parent, {"claims.trust_builder_words": True})[1])
        self.assertIn("integer", self.L.bounded(parent, {"verifier.min_tests": 99})[1])

    def test_resumes_half_done_generation_and_replays(self):
        self.L.state["current"] = {"gen": 1, "parent": self.L.state["parent"], "step": "propose", "started": "x"}
        self.L.commit()
        g = improve.Loop(SCRATCH).generation()
        self.assertEqual(g["gen"], 1)
        again = self.L.run_task(g["parent"], self.L.tasks("smoke")[0], 0, False)
        self.assertTrue(again["replayed"])


if __name__ == "__main__":
    unittest.main()
