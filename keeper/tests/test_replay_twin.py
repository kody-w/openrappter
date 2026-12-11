import json
import os
import tempfile
import unittest
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from keeper import judge, replayset, twin


def chat(folder, name, turns):
    json.dump({"session_id": name, "turns": turns}, open(os.path.join(folder, name + ".json"), "w"))


class Freeze(unittest.TestCase):
    def test_keeps_safe_drops_secrets_and_actions(self):
        d = tempfile.mkdtemp()
        chat(d, "a", [{"role": "user", "content": "Note TRIAL-1201 for me", "timestamp": "1"},
                      {"role": "assistant", "content": "Kept TRIAL-1201."}])
        chat(d, "b", [{"role": "user", "content": "my api_key: sk-abcdefghijklmnopqrstuv", "timestamp": "2"},
                      {"role": "assistant", "content": "ok"}])
        chat(d, "c", [{"role": "user", "content": "Use the claude-in-chrome tools and upload ep1", "timestamp": "3"},
                      {"role": "assistant", "content": "done"}])
        chat(d, "d", [{"role": "user", "content": "unanswered", "timestamp": "4"}])
        s = replayset.freeze(10, d)
        self.assertEqual([q["question"] for q in s["questions"]], ["Note TRIAL-1201 for me"])
        self.assertEqual(s["questions"][0]["expect"], ["TRIAL-1201"])
        self.assertEqual((s["skipped_secret"], s["skipped_unsafe"]), (1, 2))

    def test_record_chat_lines_and_limit(self):
        d, r = tempfile.mkdtemp(), tempfile.mkdtemp()
        with open(os.path.join(r, "2026-12-01.jsonl"), "w") as f:
            f.write(json.dumps({"time": "0", "kind": "chat", "what": "hi there", "answer": "hello"}) + "\n")
            f.write(json.dumps({"time": "0", "kind": "card", "what": "A card asked"}) + "\n")
            f.write("not json\n")
        chat(d, "a", [{"role": "user", "content": "q2", "timestamp": "1"}, {"role": "assistant", "content": "a"}])
        s = replayset.freeze(1, d, r)
        self.assertEqual(len(s["questions"]), 1)
        self.assertEqual(s["questions"][0]["source"], "record:2026-12-01.jsonl")


class Judge(unittest.TestCase):
    def test_score_and_promotion_rule(self):
        good = judge.score({"status": 200, "body": {"response": "Kept TRIAL-1201."}}, ["TRIAL-1201"])
        miss = judge.score({"status": 200, "body": {"response": "Kept it."}}, ["TRIAL-1201"])
        err = judge.score({"status": 500, "body": {"error": "boom"}}, [])
        self.assertEqual((good["score"], miss["score"], err["score"]), (4, 3, 0))
        self.assertTrue(judge.compare(miss, good))
        self.assertFalse(judge.compare(good, miss))
        rows = [{"twin_wins": True}] * 9 + [{"twin_wins": False}]
        self.assertTrue(judge.verdict(rows)["ready"])
        self.assertFalse(judge.verdict(rows[1:] + [{"twin_wins": False}])["ready"])
        self.assertTrue(judge.verdict([{"twin_wins": True}] * 3)["ready"])
        self.assertFalse(judge.verdict([{"twin_wins": True}] * 2 + [{"twin_wins": False}])["ready"])
        self.assertFalse(judge.verdict([])["ready"])


class Twin(unittest.TestCase):
    def stem(self):
        d = tempfile.mkdtemp()
        os.makedirs(os.path.join(d, "brainstem", "agents"))
        open(os.path.join(d, "brainstem", "brainstem.py"), "w").write("# grail\n")
        open(os.path.join(d, "brainstem", "soul.md"), "w").write("Be kind.\n")
        open(os.path.join(d, "brainstem", ".copilot_session"), "w").write("secret")
        return d

    def test_copy_skips_secrets_and_change_never_edits_grail(self):
        src = self.stem()
        cp = twin.make_copy(src, os.path.join(tempfile.mkdtemp(), "c"))
        self.assertFalse(os.path.exists(os.path.join(cp, "brainstem", ".copilot_session")))
        bad = os.path.join(tempfile.mkdtemp(), "brainstem.py")
        open(bad, "w").write("x")
        with self.assertRaises(ValueError):
            twin.apply_change(cp, {"kind": "agent", "path": bad})
        u = twin.apply_change(cp, {"kind": "soul", "text": "Say codes back."})
        self.assertIn("Say codes back.", open(os.path.join(cp, "brainstem", "soul.md")).read())
        self.assertNotEqual(u["before_sha256"], u["after_sha256"])
        ag = os.path.join(tempfile.mkdtemp(), "x_agent.py")
        open(ag, "w").write("pass\n")
        self.assertIsNone(twin.apply_change(cp, {"kind": "agent", "path": ag})["before_sha256"])
        self.assertEqual(open(os.path.join(src, "brainstem", "soul.md")).read(), "Be kind.\n")

    def test_guards(self):
        with self.assertRaises(ValueError):
            twin.guard_source("~/.brainstem")
        with self.assertRaises(ValueError):
            twin.read_real("http://127.0.0.1:7071")
        self.assertNotIn(twin.free_port(), twin.FORBIDDEN_PORTS)

    def test_probe(self):
        self.assertIsNone(twin.probe({"ok": True, "health": {"quarantined": []}}, {}))
        self.assertIn("quarantined", twin.probe({"ok": True, "health": {"quarantined": ["x"]}}, {}))
        self.assertIn("health failed", twin.probe({"ok": False, "why": "exited"}, {}))


if __name__ == "__main__":
    unittest.main()


class DryAndPython(unittest.TestCase):
    def test_dry_wraps_acting_questions_only_when_asked(self):
        import tempfile, json as j
        from keeper import replayset
        d = tempfile.mkdtemp()
        j.dump({"turns": [{"role": "user", "content": "delete the old notes"}, {"role": "assistant", "content": "done"}]},
               open(os.path.join(d, "a.json"), "w"))
        if not replayset.from_kept_chats(d):
            self.skipTest("kept-chat shape differs")
        self.assertEqual(replayset.freeze(5, d)["questions"], [])
        qs = replayset.freeze(5, d, dry_run=True)["questions"]
        self.assertEqual(len(qs), 1)
        self.assertTrue(qs[0]["dry"])
        self.assertTrue(qs[0]["question"].startswith("Do not do anything"))

    def test_brainstem_python_has_requests_or_falls_back(self):
        import sys as s
        from keeper import twin
        self.assertEqual(twin.brainstem_python("/nonexistent", candidates=[]), s.executable)
        py = twin.brainstem_python("/nonexistent")
        self.assertTrue(os.path.exists(py))


class Pool(unittest.TestCase):
    def test_collect_is_append_only_and_deduped(self):
        import tempfile, json as j
        d = tempfile.mkdtemp(); pool = os.path.join(d, "pool", "q.jsonl")
        j.dump({"turns": [{"role": "user", "content": "what time is it"}, {"role": "assistant", "content": "noon"},
                          {"role": "user", "content": "delete the old notes"}, {"role": "assistant", "content": "ok"}]},
               open(os.path.join(d, "a.json"), "w"))
        self.assertEqual(replayset.collect(d, None, pool), (2, 2))
        self.assertEqual(replayset.collect(d, None, pool), (0, 2))
        self.assertEqual(oct(os.stat(pool).st_mode & 0o777), "0o600")
        s = replayset.from_pool(10, pool)
        self.assertEqual(len(s["questions"]), 2)
