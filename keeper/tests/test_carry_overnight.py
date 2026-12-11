import json, os, sys, tempfile, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from keeper.carry import Change, apply, undo, carry, guard_home, TARGETS  # noqa: E402
from keeper.overnight import IdleGate, morning_card, run_overnight  # noqa: E402
from keeper.trial import StubTrial, Score  # noqa: E402

C = Change("cite-sources", "Say where each fact came from", "When you state a fact, name the file or page it came from.")


def snapshot(root: Path) -> dict:
    return {str(p.relative_to(root)): (p.read_bytes() if p.is_file() else None)
            for p in sorted(root.rglob("*")) if ".openrappter-keeper" not in p.parts}


class Carry(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory(); self.home = Path(self.t.name)
        (self.home / ".brainstem").mkdir()
        (self.home / ".brainstem/soul.md").write_text("I am the plain soul.\n")

    def tearDown(self):
        self.t.cleanup()

    def test_refuses_real_home_and_non_temp(self):
        with self.assertRaises(PermissionError):
            guard_home(os.path.expanduser("~"))
        with self.assertRaises(PermissionError):
            guard_home("/usr/local")
        with self.assertRaises(PermissionError):
            apply(C, "claude-code", os.path.expanduser("~"))

    def test_each_target_lands_in_its_home(self):
        for t in TARGETS:
            apply(C, t, str(self.home))
        for d in (".claude", ".codex", ".copilot"):
            md = (self.home / d / "skills/cite-sources/SKILL.md").read_text()
            self.assertIn("name: cite-sources", md)
        soul = (self.home / ".brainstem/soul.md").read_text()
        self.assertTrue(soul.startswith("I am the plain soul.\n"))
        self.assertIn("keeper:cite-sources", soul)

    def test_undo_is_exact(self):
        before = snapshot(self.home)
        for t in TARGETS:
            undo(apply(C, t, str(self.home)))
        self.assertEqual(snapshot(self.home), before)

    def test_keeps_only_where_it_wins(self):
        before_soul = (self.home / ".brainstem/soul.md").read_bytes()
        trial = StubTrial({"claude-code": (8, 10), "codex": (5, 10), "copilot": (7, 10), "brainstem": (2, 10)})
        r = carry(C, str(self.home), trial)
        self.assertEqual([o.target for o in r.outcomes if o.kept], ["claude-code", "copilot"])
        self.assertFalse((self.home / ".codex").exists())
        self.assertEqual((self.home / ".brainstem/soul.md").read_bytes(), before_soul)
        self.assertEqual(len(trial.calls), 4)

    def test_bad_name(self):
        with self.assertRaises(ValueError):
            Change("../escape", "x", "y")


class Overnight(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory(); self.home = Path(self.t.name)

    def tearDown(self):
        self.t.cleanup()

    def gate(self, cpu, keys):
        g = IdleGate(max_cpu=0.3, idle_minutes=10)
        g.cpu = lambda: cpu; g.keys = lambda: keys
        return g

    def test_gate(self):
        self.assertTrue(self.gate(0.1, 700).check()[0])
        self.assertFalse(self.gate(0.9, 700).check()[0])
        self.assertFalse(self.gate(0.1, 30).check()[0])

    def test_waits_then_gives_up(self):
        ok, seen = self.gate(0.9, 0).wait(poll=1, give_up=3, sleep=lambda s: None)
        self.assertFalse(ok); self.assertEqual(len(seen), 4)

    def test_busy_machine_runs_nothing(self):
        r = run_overnight(str(self.home), [C], StubTrial(), gate=self.gate(0.9, 0), poll=1, give_up=0)
        self.assertFalse(r["idle"]); self.assertFalse((self.home / ".openrappter").exists())

    def test_card_shape_matches_core(self):
        p = morning_card(self.home, "Claude Code", 8, 10, ["claude-code (cite-sources)"], now=1796000000)
        d = json.loads(p.read_text())
        self.assertEqual(set(d), {"id", "title", "ctx", "opts", "source", "created", "change"})  # Swift Codable ignores "change"
        self.assertEqual(d["title"], "Your Claude Code got better at 8 of 10 of your real questions.")
        self.assertEqual([o["label"] for o in d["opts"]], ["Keep", "Undo"])
        self.assertTrue(d["opts"][0]["rec"])
        self.assertEqual(p.name, d["id"] + ".json")
        self.assertNotIn(d["source"], {"follow-up", "sense", "checkin"})   # not a quiet suggestion

    def test_idle_run_writes_one_card(self):
        trial = StubTrial({"claude-code": (8, 10), "codex": (4, 10), "copilot": (4, 10), "brainstem": (4, 10)})
        r = run_overnight(str(self.home), [C], trial, "Claude Code", gate=self.gate(0.0, 9999))
        self.assertTrue(r["idle"])
        cards = list((self.home / ".openrappter/needs").glob("*.json"))
        self.assertEqual(len(cards), 1)
        self.assertIn("8 of 10", json.loads(cards[0].read_text())["title"])


if __name__ == "__main__":
    unittest.main()
