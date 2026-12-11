import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from keeper.carry import Change
from keeper.trial import TwinTrial


class RealTrialSeam(unittest.TestCase):
    def test_brainstem_target_uses_the_twin_verdict_and_soul_change(self):
        seen = {}
        def fake(rs, src, change, out, ai=None, real_url=None):
            seen.update(change=change, out=out); return {"verdict": {"wins": 3, "of": 3}, "safe_mode": None}
        t = TwinTrial({"questions": []}, "/src", "/out", runner=fake)
        s = t.run(Change("cite-sources", "cite", "Always cite."), "brainstem", "/h")
        self.assertEqual((s.wins, s.total), (3, 3)); self.assertTrue(s.beats_floor())
        self.assertEqual(seen["change"], {"kind": "soul", "text": "Always cite."})

    def test_safe_mode_and_unreplayable_targets_never_win(self):
        t = TwinTrial({}, "/s", "/o", runner=lambda *a, **k: {"verdict": {"wins": 3, "of": 3}, "safe_mode": {"r": 1}})
        c = Change("x", "x", "x")
        self.assertFalse(t.run(c, "brainstem", "/h").beats_floor())
        self.assertFalse(t.run(c, "codex", "/h").beats_floor())


if __name__ == "__main__":
    unittest.main()


class Sealed(unittest.TestCase):
    def test_sealed_home_has_no_hooks_and_ai_runs_hooks_off(self):
        import json, os, tempfile
        from keeper import twin
        t = tempfile.mkdtemp(); home, settings = twin.seal_home(t)
        self.assertEqual(json.load(open(settings)), {"disableAllHooks": True})
        self.assertFalse(os.path.exists(os.path.join(home, ".claude", "settings.json")))
        self.assertEqual(set(json.load(open(os.path.join(home, ".claude.json")))) - {"oauthAccount", "userID", "hasCompletedOnboarding"}, set())
        self.assertIn("--settings", twin.sealed_ai("claude -p --model haiku", settings))
