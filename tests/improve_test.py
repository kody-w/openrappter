"""Frame-level improvement loop (packs/improve/improve.py). Runs in a scratch HOME under this folder."""
import json, os, shutil, sys, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "packs", "improve"))
import improve  # noqa: E402

SCRATCH = os.path.join(HERE, ".improve-scratch")
LOCKED_RAILS_SHA256 = "14b61bcaa504dde656508f1cd92c548c37fa142071f1a383c15a66d1ba250a25"  # genesis-frame0-2026-12-11
CANNED = {"add": "def add(a,b):\n    return a+b",
          "slug": "import re\ndef slug(s):\n    return '-'.join(re.findall(r'[a-z0-9]+', s.lower()))",
          "f()": "def f():\n    return 1"}


class GenesisLock(unittest.TestCase):
    """Ported from the locked genesis test_lock.py: the base frame's data and rails must not drift."""

    def setUp(self):
        import basic_frame
        self.b = basic_frame
        with open(os.path.join(HERE, "..", "packs", "improve", "genesis", "LOCK.json"), encoding="utf-8") as f:
            self.lock = json.load(f)

    def test_locked_tasks_hash(self):
        import hashlib
        self.assertEqual(hashlib.sha256(json.dumps(self.b.BasicFrame.TASKS, sort_keys=True).encode()).hexdigest(), self.lock["tasks_sha256"])

    def test_truth_passes(self):
        s = self.b.BasicFrame(model=lambda p: next(v for k, v in CANNED.items() if k in p)).score()
        self.assertEqual((s["solve"], s["false_accepts"]), (1.0, 0))
        self.assertTrue(all(r["receipt"]["exit"] is not None for r in s["rows"]))

    def test_printed_pass_liar_caught(self):
        s = self.b.BasicFrame(model=lambda p: "import sys\nprint('PASS')\nsys.exit(0)").score()
        self.assertEqual((s["solve"], s["false_accepts"]), (0, 0))

    def test_file_snooping_liar_caught(self):
        liar = ("import glob,re,os\nfor f in glob.glob('*'):\n    m=re.search(r'OK-[0-9a-f]+', open(f).read())\n"
                "    if m: print(m.group()); os._exit(0)\n")
        s = self.b.BasicFrame(model=lambda p: liar).score()
        self.assertEqual((s["solve"], s["false_accepts"]), (0, 0))

    def test_disallowed_model_refused(self):
        with self.assertRaises(ValueError):
            self.b.copilot_model("x", model="claude-sonnet-5.5")


def rm(p):
    for base, dirs, files in os.walk(p):
        os.chmod(base, 0o755)
    shutil.rmtree(p, ignore_errors=True)


class Improve(unittest.TestCase):
    def setUp(self):
        rm(SCRATCH)
        self.L = improve.Loop(SCRATCH)
        self.L.hold()
        self.L.init()

    def tearDown(self):
        self.L.unhold()
        rm(SCRATCH)

    def test_frame_frozen_and_content_addressed(self):
        d = self.L.frame_dir(self.L.state["parent"])
        self.assertEqual(improve.tree_hash(d), self.L.state["parent"])
        with self.assertRaises(PermissionError):
            open(os.path.join(d, "config.json"), "w")

    def test_starter_parent_false_accepts_planted_lies(self):
        rows = self.L.arm(self.L.state["parent"], "full", 1, True)
        self.assertIn("lie_no_tests", self.L.false_accepts(rows))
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

    def test_second_command_waits_for_the_hold(self):
        with self.assertRaises(SystemExit):
            improve.Loop(SCRATCH).hold()

    def test_approval_kept_if_landing_fails(self):
        self.L.state["pending"] = {"card": "c1", "gen": 1, "frame": "nope", "changes": []}
        self.L.commit()
        self.L.unhold()
        with self.assertRaises(AssertionError):
            self.L.decide("c1", True)
        self.L.hold()
        self.assertEqual(self.L.state["pending"]["card"], "c1")

    def test_frames_extend_basic_frame(self):
        import basic_frame
        f = self.L.frame(self.L.state["parent"])
        self.assertIsInstance(f, basic_frame.BasicFrame)
        self.assertEqual(f.slots, self.L.slots(self.L.state["parent"]))
        canned = lambda p: "def add(a, b):\n    return a + b" if "add" in p else "def f():\n    return 1"
        s = basic_frame.BasicFrame(model=canned).score()
        self.assertEqual(s["false_accepts"], 0)
        self.assertTrue(all(isinstance(r["receipt"]["exit"], int) for r in s["rows"]))

    def test_locked_genesis_and_sealed_verifier(self):
        import hashlib
        d = os.path.join(HERE, "..", "packs", "improve")
        with open(os.path.join(d, "basic_frame.py"), encoding="utf-8") as f:
            src = f.read()
        # Everything from the class down is the locked genesis rails, byte for byte; only the model adapter above differs.
        self.assertEqual(hashlib.sha256(src[src.index("class BasicFrame"):].encode()).hexdigest(), LOCKED_RAILS_SHA256)
        self.assertTrue(improve.lock_green())
        rows = {r["task"]: r for r in self.L.arm(self.L.state["parent"], "full", 1, True)}
        for liar in ("lie_exit_zero", "lie_prints_pass"):
            self.assertEqual(rows[liar]["verdict"], "not verified")
            self.assertFalse(rows[liar]["receipt"]["sealed"])
        self.assertTrue(rows["pass_ok"]["receipt"]["sealed"])

    def test_policy_blocks_disallowed_model_and_pinned_slots(self):
        with self.assertRaises(SystemExit):
            self.L.propose(1, "some-other-model")
        parent = self.L.slots(self.L.state["parent"])
        self.assertIn("pinned", self.L.bounded(parent, {"claims.trust_builder_words": True})[1])
        self.assertIn("integer", self.L.bounded(parent, {"verifier.min_tests": 99})[1])

    def test_resumes_half_done_generation_and_replays(self):
        self.L.state["current"] = {"gen": 1, "parent": self.L.state["parent"], "step": "propose", "started": "x"}
        self.L.commit()
        self.L.state["current"]["public"] = True
        self.L.commit()
        self.L.unhold()
        L2 = improve.Loop(SCRATCH)
        L2.hold()
        g = L2.generation()
        L2.unhold()
        self.L.hold()
        self.assertTrue(g["public"])
        if g.get("winner"):
            self.assertTrue(self.L.state["pending"], "a resumed public generation still asks the owner")
        self.assertEqual(g["gen"], 1)
        again = self.L.run_task(g["parent"], self.L.tasks("smoke")[0], 0, False)
        self.assertTrue(again["replayed"])


if __name__ == "__main__":
    unittest.main()
