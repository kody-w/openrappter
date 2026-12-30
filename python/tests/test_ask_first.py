import json
import time
from pathlib import Path
from unittest.mock import Mock, mock_open, patch

import pytest

from openrappter import needs
from openrappter.agents.computer_use_agent import ComputerUseAgent
from openrappter.agents.learn_new_agent import LearnNewAgent


@pytest.fixture(autouse=True)
def sandbox(monkeypatch, tmp_path):
    monkeypatch.setenv("OPENRAPPTER_HOME", str(tmp_path))
    monkeypatch.setenv("OPENRAPPTER_NEEDS_DIR", str(tmp_path / "needs"))
    monkeypatch.setenv("PATH", str(tmp_path))


def respond(choice):
    card, = needs.list_open()
    needs.answer(card["id"], choice, "cli")
    return card


def test_click_requires_an_exact_one_time_answer():
    agent = ComputerUseAgent()
    agent._run_cg = Mock(return_value="")
    click = dict(action="click", x=10, y=20)
    assert json.loads(agent.perform(**click, approval_policy="full"))["message"] == (
        "Waiting for your OK on the card I just showed you."
    )
    agent.perform(**click)
    respond(2)
    assert json.loads(agent.perform(**click))["approval"] == "declined"
    agent.perform(**click)
    respond(1)
    assert json.loads(agent.perform(action="click", x=11, y=20))["approval"] == "pending"
    agent._run_cg.assert_not_called()
    assert json.loads(agent.perform(**click))["status"] == "success"
    assert json.loads(agent.perform(**click))["approval"] == "pending"
    agent._run_cg.assert_called_once()


def test_session_grants_are_separate_from_screenshots():
    agent = ComputerUseAgent()
    agent._screenshot = Mock(return_value="captured")
    agent._run_cg = Mock(return_value="")
    agent.perform()
    agent._screenshot.assert_not_called()
    respond(1)
    assert agent.perform() == agent.perform() == "captured"
    agent.perform(action="click", x=1, y=2)
    respond(3)
    agent.perform(action="click", x=1, y=2)
    agent.perform(action="click", x=2, y=3)
    assert agent._run_cg.call_count == 2
    assert json.loads(ComputerUseAgent().perform(action="click", x=2, y=3))["approval"] == "pending"


def test_withdrawn_and_expired_answers_do_not_authorize_clicks(monkeypatch):
    agent = ComputerUseAgent()
    agent._run_cg = Mock(return_value="")
    click = dict(action="click", x=10, y=20)
    agent.perform(**click)
    needs.withdraw(respond(1)["id"])
    assert json.loads(agent.perform(**click))["approval"] == "declined"
    agent.perform(**click)
    card = respond(1)
    monkeypatch.setattr(time, "time", lambda: card["expires"] + 1)
    assert json.loads(agent.perform(**click))["approval"] == "declined"
    agent._run_cg.assert_not_called()


def test_create_only_writes_and_installs_the_approved_plan(tmp_path):
    agent = LearnNewAgent()
    agent.agents_dir = tmp_path
    agent._generate_agent_code = Mock(return_value="import nonexistent_one\nimport nonexistent_two")
    agent._install_dependencies = Mock(return_value={"success": False, "error": "stub"})
    request = dict(name="Notes", description="Sort\nnotes")
    target = tmp_path / "notes_agent.py"
    write = mock_open()
    real_open = Path.open

    def open_file(path, *args, **kwargs):
        if path == target:
            return write(*args, **kwargs)
        return real_open(path, *args, **kwargs)

    with patch.object(Path, "open", open_file):
        assert json.loads(agent.perform(**request))["approval"] == "pending"
        card = respond(2)
        assert "Notes" in card["title"]
        assert card["ctx"] == "Sort notes\nPackages to install: nonexistent_one, nonexistent_two"
        assert json.loads(agent.perform(**request))["approval"] == "declined"
        agent.perform(**request)
        write.assert_not_called()
        assert not target.exists()
        agent._install_dependencies.assert_not_called()
        respond(1)
        agent.perform(**request)
    write().write.assert_called_once_with(agent._generate_agent_code.return_value)
    assert agent._generate_agent_code.call_count == 2
    agent._install_dependencies.assert_called_once_with(["nonexistent_one", "nonexistent_two"])


def test_list_needs_no_card_but_delete_does(tmp_path):
    agent = LearnNewAgent()
    agent.agents_dir = tmp_path
    target = tmp_path / "notes_agent.py"
    target.touch()
    assert json.loads(agent.perform(action="list"))["count"] == 1
    assert not needs.list_open()
    agent.perform(action="delete", name="Notes")
    assert target.exists()
    respond(1)
    agent.perform(action="delete", name="Notes")
    assert not target.exists()


@pytest.mark.parametrize("policy", ["full", "deny"])
def test_config_policy_applies_to_both_agents_without_cards(tmp_path, policy):
    (tmp_path / "config.json5").write_text(json.dumps({"security": {"approvalPolicy": policy}}))
    computer = ComputerUseAgent()
    computer._run_cg = Mock(return_value="")
    generator = LearnNewAgent()
    generator.agents_dir = tmp_path
    expected = "success" if policy == "full" else "error"
    assert json.loads(computer.perform(action="click", x=1, y=2))["status"] == expected
    assert computer._run_cg.called == (policy == "full")
    assert json.loads(generator.perform(name="Notes", description="Sort notes"))["status"] == expected
    assert (tmp_path / "notes_agent.py").exists() == (policy == "full")
    assert not needs.list_open()
