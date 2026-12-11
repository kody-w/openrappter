"""Tests for the herdr digest. Screens are real ones captured from herdr 0.9.5 (Copilot CLI's trust question) or
drawn the way Claude Code draws its approval box. No herdr is started here."""
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import herd_agent as h  # noqa: E402

COPILOT = open(os.path.join(HERE, "fixtures", "copilot-trust.txt"), encoding="utf-8").read()
CLAUDE = ("╭──────────────────────────────────────────╮\n│ Bash command                              │\n│                                           │\n"
          "│   rm -rf build && make test               │\n│   Clean and rerun the tests               │\n│                                           │\n"
          "│ Do you want to proceed?                   │\n│ ❯ 1. Yes                                  │\n"
          "│   2. Yes, and don't ask again for make    │\n│   3. No, and tell Claude what to do (esc) │\n╰──────────────────────────────────────────╯\n")


def agent(status, seq, kind="claude"):
    return {"kind": kind, "name": kind + "-1", "status": status, "cwd": "/tmp/app", "pane": "w1:p1", "seq": seq}


def plain(s):
    import re
    return not any(w in ("AI", "AIs") for w in re.split(r"[^A-Za-z0-9]+", s))


class Herd(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp(prefix="herd-digest-")
        os.environ["OPENRAPPTER_HOME"] = self.home

    def card(self, cid):
        return json.load(open(os.path.join(self.home, "needs", cid + ".json"), encoding="utf-8"))

    def test_a_real_question_is_read_with_what_it_is_about_and_its_choices(self):
        d = h.parse_dialog(COPILOT)
        self.assertEqual(d["question"], "Do you trust the files in this folder?")
        self.assertEqual([k for k, _ in d["choices"]], ["1", "2", "3"])
        self.assertEqual(d["choices"][1][1], "Yes, and remember this folder for future sessions")
        self.assertTrue(any("run code and shell commands" in l for l in d["about"]), d["about"])
        c = h.parse_dialog(CLAUDE)
        self.assertEqual(c["question"], "Do you want to proceed?")
        self.assertTrue(any("rm -rf build && make test" in l for l in c["about"]), "the command being approved is shown")
        self.assertIsNone(h.parse_dialog("❯ write a test\n  thinking…"))

    def test_a_waiting_helper_gets_one_card_that_never_answers_itself_and_comes_down_when_answered_elsewhere(self):
        self.assertEqual(h.offer([agent("blocked", 7)], lambda a: CLAUDE), 1)
        self.assertEqual(h.offer([agent("blocked", 7)], lambda a: CLAUDE), 0, "one card per question")
        c = self.card("herd-w1_p1-7")
        self.assertTrue(c["title"].startswith("Claude Code in /tmp/app asks: Do you want to proceed?"), c["title"])
        self.assertIn("rm -rf build && make test", c["ctx"])
        self.assertEqual(c["opts"][-1]["label"], "Not now")
        self.assertTrue(len(c["opts"]) >= 2 and all("rec" not in o for o in c["opts"]), "nothing recommended: the needs box never picks it")
        self.assertEqual(c["opts"][0]["action"], "herd:key:w1:p1:7:1", "bound to this helper's very question")
        h.offer([agent("working", 8)], lambda a: None)
        with open(os.path.join(self.home, "needs", "herd-w1_p1-7.answer.json"), encoding="utf-8") as f:
            ans = json.load(f)
        self.assertEqual(ans["by"], "herd", "taken down by the digest, never counted as the person's press")

    def test_disconnecting_leaves_no_card_behind(self):
        h.offer([agent("blocked", 7), dict(agent("blocked", 2, "codex"), pane="w2:p1")], lambda a: CLAUDE)
        h.disconnect(None)
        for cid in ("herd-w1_p1-7", "herd-w2_p1-2"):
            self.assertTrue(os.path.exists(os.path.join(self.home, "needs", cid + ".answer.json")), cid)

    def test_a_press_is_refused_unless_it_is_one_digit_and_not_now_changes_nothing(self):
        self.assertIn("isn't one I can press", h.press("herd:key:w1:p1:7:y"))
        self.assertIn("keeps waiting", h.press("herd:no:"))
        self.assertIsNone(h.press("estate:no:"))

    def test_words_on_screen_are_plain(self):
        said = h.describe([agent("working", 1), dict(agent("blocked", 3, "copilot"), cwd="/tmp/x", pane="w2:p1")])
        self.assertIn("Claude Code in /tmp/app is working", said)
        self.assertIn("Copilot CLI in /tmp/x is waiting on you", said)
        self.assertTrue(plain(said) and plain(h.describe([])), said)
        self.assertTrue(plain(h.HerdAgent().metadata["description"]))

    def test_the_carried_herdr_is_pinned_for_every_computer_and_lives_in_this_folder(self):
        for p in ("macos-aarch64", "macos-x86_64", "windows-x86_64", "linux-x86_64"):
            self.assertTrue(h.PIN["assets"][p].startswith("https://github.com/herdrdev/herdr/releases/download/v" + h.PIN["version"]), p)
            self.assertEqual(len(h.PIN["sha256"][p]), 64, p)
        self.assertIn(h.plat(), h.PIN["assets"])
        self.assertTrue(h.own_bin().startswith(h.HERE), "removing the controller's folder removes its herdr")

    def test_start_says_plainly_what_is_missing_and_starts_nothing(self):
        ok, said = h.start("notreal", "/tmp")
        self.assertFalse(ok); self.assertIn("Say which helper", said)
        ok, said = h.start("claude", "/no/such/folder")
        self.assertFalse(ok); self.assertIn("isn't a folder here", said)


if __name__ == "__main__":
    unittest.main()
