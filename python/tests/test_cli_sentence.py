"""A sentence on the command line, without an AI."""
import json
import sys

import pytest

from openrappter import cli
from openrappter.agents.basic_agent import BasicAgent


@pytest.fixture
def said(monkeypatch, capsys, tmp_path):
    """Runs the command with stand-ins for the agents. -> (exit code, what it printed, what was called)"""
    called = []

    def agent(name, answer):
        class StandIn(BasicAgent):
            def __init__(self):
                super().__init__(name=name, metadata={"name": name, "description": "cat potatoes key where store",
                                 "parameters": {"properties": {"action": {"enum": ["list", "bash", "fetch"]}}}})

            def perform(self, **kwargs):
                called.append((name, {k: v for k, v in kwargs.items() if not k.startswith("_")}))
                return json.dumps(answer)
        return StandIn()

    facts = [{"message": "the spare key is with Sam"}, {"message": "the car key is red"}]
    agents = {
        "Shell": agent("Shell", {"status": "success", "output": "a\nb\n"}),
        "ManageMemory": agent("ManageMemory", {"status": "success", "message": "Stored"}),
        "ContextMemory": agent("ContextMemory", {"status": "success", "message": "Found 1", "formatted": "• the spare key", "memories": facts}),
        "LearnNew": agent("LearnNew", {"status": "error", "message": "No"}),
        "Web": agent("Web", {"status": "success", "message": "web"}),
    }
    monkeypatch.setattr(cli.AgentRegistry, "discover_agents", lambda self: None)
    monkeypatch.setattr(cli.AgentRegistry, "get_all_agents", lambda self: agents)
    monkeypatch.setattr(cli.CopilotProvider, "is_available", False)

    def run(*words):
        called.clear()
        monkeypatch.setattr(sys, "argv", ["openrappter", *words])
        code = cli.main() or 0
        return code, capsys.readouterr().out.strip(), [(name, args.get("query") or args.get("path"), args.get("action")) for name, args in called]
    return run


@pytest.mark.parametrize("sentence", [
    "what does the cat eat?", "how do I store potatoes?", "save my marriage", "learning is fun", "hello",
    "the command I run every day is hard", "web pages are slow", "git is a tool",
    "Web pages are slow", "Shell fish is tasty", "note taking is hard", "$5 is too much",
])
def test_no_word_in_passing_starts_an_agent(said, sentence):
    code, out, called = said(sentence)
    assert code == 1 and out.startswith("No AI answers right now")
    assert all(name == "ContextMemory" for name, *_ in called)  # A question may look into the memory.


def test_what_a_sentence_says_at_its_beginning_is_done(said):
    assert said("remember", "that", "the", "key", "is", "red") == (0, "Stored", [("ManageMemory", "the key is red", None)])
    assert said("Please remember: tea is out")[2] == [("ManageMemory", "tea is out", None)]
    assert said("bash ls") == (0, "a\nb", [("Shell", "ls", "bash")])
    assert said("list dir src")[2] == [("Shell", "src", "list")]
    assert said("Shell list src")[2] == [("Shell", "src", "list")]
    assert said("Web: https://example.com")[2] == said("use Web https://example.com")[2] == [("Web", "https://example.com", None)]
    assert said("note: tea is out")[2] == said("Note that tea is out")[2] == [("ManageMemory", "tea is out", None)]
    assert said("learn to dance")[0] == 1
    assert said("what do you remember about the key?")[:2] == (0, "This is what I remember about that:\n- the spare key is with Sam\n- the car key is red")
    assert "spare key" in said("what do you know about me?")[1] and "spare key" in said("recall everything")[1]
    assert said("recall quantum physics")[:2] == (0, "I found nothing with these words in my memory.")


def test_a_question_is_answered_from_the_memory_only_when_all_of_it_is_there(said):
    assert said("where is the spare key?")[:2] == (0, "This is what I remember about that:\n- the spare key is with Sam")
    assert said("where is the garden key?")[0] == 1
    assert said("remember when we met?")[2] in ([], [("ContextMemory", None, None)])  # A question stores nothing.


def test_a_script_sees_what_failed(said, monkeypatch):
    monkeypatch.setattr(cli.AgentRegistry, "get_agent", lambda self, name: None)
    assert said("--exec", "Nope", "x")[0] == 1
    assert said("")[0] == 2  # And no conversation opens.


@pytest.mark.parametrize("answer, shown", [('["a", "b"]', '["a", "b"]'), ('"hi"', "hi"), ("42", "42"), ("Plain words", "Plain words")])
def test_whatever_an_ai_answers_is_shown(said, monkeypatch, answer, shown):
    monkeypatch.setattr(cli.CopilotProvider, "chat", lambda self, **_: {"content": answer, "tool_calls": None, "error": None})
    assert said("Give me something")[:2] == (0, shown)
