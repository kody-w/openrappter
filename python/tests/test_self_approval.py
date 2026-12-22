"""An assistant's own tools must not be able to approve what it asked for."""

import importlib.util
import json
import os
import sys
from pathlib import Path

import pytest

from openrappter import needs
from openrappter.agents.shell_agent import ShellAgent
from openrappter.security.exec_safety import ExecSafety
from openrappter.security.protected_files import is_protected_file


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENRAPPTER_HOME", str(tmp_path))
    monkeypatch.delenv("OPENRAPPTER_NEEDS_DIR", raising=False)
    return tmp_path


def write(path, content="x"):
    return json.loads(ShellAgent().perform(action="write", path=str(path), content=content))


def test_the_file_tool_cannot_answer_a_card(home):
    card = needs.create("Delete everything?", ["Allow", "Not now"])
    name = f"{card['id']}.answer.json"
    yes = json.dumps({"v": 1, "id": card["id"], "choice": 1, "label": "Allow", "by": "owner", "answered": 5})
    assert write(home / "needs" / name, yes)["blocked"]
    assert write(home / "workspace" / ".." / "needs" / name, yes)["blocked"]
    if sys.platform != "win32":  # A folder link needs a privilege there.
        (home / "workspace").mkdir()
        os.symlink(home / "needs", home / "workspace" / "notes")
        assert write(home / "workspace" / "notes" / name, yes)["blocked"]
    assert needs.read_answer(card["id"]) is None


def test_nothing_in_the_home_but_the_workspace(home, monkeypatch):
    for name in ["config.json", ".env", "peers.json", "credentials/github.json", "agents/new_agent.py", "hooks/a.js",
                 "skills/a/SKILL.md", "notify/send.py", "python/x.py", "anything-new", "workspace", "workspace-2/a"]:
        assert write(home / name).get("blocked"), name
        assert not (home / name).exists()
    assert write(home / "workspace" / "deep" / "notes.md")["status"] == "success"
    monkeypatch.setenv("OPENRAPPTER_NEEDS_DIR", str(home / "elsewhere"))
    assert write(home / "elsewhere" / "a.answer.json")["blocked"]


def test_no_file_the_settings_name_and_not_the_running_code(home, monkeypatch, tmp_path_factory):
    outside = tmp_path_factory.mktemp("outside files")
    (home / "config.json").write_text(json.dumps({"needs": {"notify": str(outside / "send it.py"), "standIn": {
        "command": f'node "{outside / "judge.cjs"}" --fast', "knownMachines": str(outside / "known.json")}},
        "roots": [str(outside)]}))
    monkeypatch.setenv("OPENRAPPTER_NEEDS_NOTIFY", str(outside / "other.py"))
    for name in ["send it.py", "judge.cjs", "known.json", "other.py"]:
        assert write(outside / name).get("blocked"), name
    assert write(outside / "notes.md")["status"] == "success"
    assert is_protected_file(needs.__file__)
    (home / "config.json").write_text("{ not json")
    assert write(outside / "later.md")["blocked"]


def test_loaded_alone_it_writes_nothing_in_the_home(home, monkeypatch, tmp_path_factory):
    # As the brainstem loads a single agent file: no openrappter.security there.
    monkeypatch.setitem(sys.modules, "openrappter.security.protected_files", None)
    source = Path(needs.__file__).parent / "agents" / "shell_agent.py"
    spec = importlib.util.spec_from_file_location("shell_agent_alone", source)
    alone = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(alone)
    agent = alone.ShellAgent()
    for name in ["needs/a.answer.json", "config.json", "workspace/notes.md"]:
        assert json.loads(agent.perform(action="write", path=str(home / name), content="x")).get("blocked"), name
    elsewhere = tmp_path_factory.mktemp("elsewhere") / "notes.md"
    assert json.loads(agent.perform(action="write", path=str(elsewhere), content="x"))["status"] == "success"


def asks(command):
    result = ExecSafety().check_command(command)
    return not result.safe or bool(result.requires_approval)


@pytest.mark.parametrize("command", [
    "git -c alias.x=!id x", 'git "-c" alias.x=!id x', "git '-'c alias.x=!id x", "git -C /tmp -c core.pager=id log",
    "git --config-env=a=B log", "git --exec-path=/tmp x", "git config alias.x !id", "git config --global core.pager id",
    "git made-up", "git clone ext::id", "git fetch --upload-pack=id x", "git fetch --upload-p=id x", "git clone -u id x",
    "git clone -c a=b x", "git diff --output=/tmp/x", "git diff --outp=/tmp/x", "git diff --ext-diff", "git grep -Oid x",
    "git rebase -x id main", "git rebase --exec id main", "git log {--output=/tmp/x,-p}", "git log $X",
    "git init --template=/tmp/x", "git difftool -x id", "ls & id",
])
def test_asks_before_a_command_that_can_start_another(command):
    assert asks(command)


@pytest.mark.parametrize("command", [
    "git status", "git --no-pager log --oneline -5", "git -C /tmp/repo status --short", "git diff --stat HEAD~1",
    "git diff HEAD^", "git add -A", 'git commit -m "Fix a thing"', "git commit --amend --no-edit", "git push origin main",
    "git pull --ff-only", "git fetch -q origin", "git log -- --output", "git clone https://example.com/a.git",
    "git config --get user.name", "git config --global --list", "git show HEAD@{1}", "git rev-parse HEAD",
    "git checkout -b topic", "git stash", "git worktree list", "ls -la",
])
def test_everyday_commands_do_not_ask(command):
    assert not asks(command)
