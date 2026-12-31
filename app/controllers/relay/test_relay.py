import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import relay_agent as relay


class RelayTest(unittest.TestCase):
    def test_saved_conversation_never_reads_or_replaces_the_composer_context(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(relay, "HOME", Path(folder)), \
                patch.object(subprocess, "run") as run:
            (relay.HOME / "onboarding").mkdir()
            cache = relay.HOME / "onboarding/relay-context.json"
            before = json.dumps({"thread": "current", "turns": [{"user": "separate conversation"}]})
            cache.write_text(before)
            (relay.HOME / "settings.json").write_text(json.dumps({
                "relay": {"name": "Copilot CLI", "thread": "current", "program": str(Path(__file__).resolve())}}))
            agent = relay.RelayAgent()
            for key in [None, "stale"]:
                self.assertFalse(agent.perform("conversation", "test", thread=key)["ok"])
            run.assert_not_called()
            run.return_value = subprocess.CompletedProcess([], 0, "done")
            self.assertTrue(agent.perform("conversation", "this chat", thread="current")["ok"])
            self.assertEqual(run.call_args.kwargs["input"], "this chat")
            self.assertEqual(cache.read_text(), before)

    def test_only_the_connected_client_receives_the_prompt(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(relay, "HOME", Path(folder)), \
                patch.object(subprocess, "run") as run:
            agent = relay.RelayAgent()
            self.assertFalse(agent.perform("ask", "hi", assistant="Claude Code")["ok"])
            run.assert_not_called()
            for name in relay.ARGS:
                selected = {"name": name, "program": str(Path(__file__).resolve())}
                (relay.HOME / "settings.json").write_text(json.dumps({"relay": selected}))
                run.return_value = subprocess.CompletedProcess([], 0, "answer\n")
                result = agent.perform("ask", "only this question")
                self.assertEqual((result["answered_by"], result["answer"]), (name, "answer"))
                args, kwargs = run.call_args
                self.assertNotIn("only this question", args[0])
                self.assertEqual(kwargs["input"], "only this question")
                run.reset_mock()
                run.side_effect = subprocess.TimeoutExpired("client", 180)
                self.assertFalse(agent.perform("ask", "hi")["ok"])
                run.assert_called_once()
                run.side_effect = None


if __name__ == "__main__":
    unittest.main()
