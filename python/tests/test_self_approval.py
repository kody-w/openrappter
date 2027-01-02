"""An assistant's own tools must not be able to approve what it asked for."""

import importlib.util
import json
import os
import shutil
import socket
import subprocess
import sys
from pathlib import Path

import pytest

from openrappter import needs
from openrappter.agents.shell_agent import ShellAgent
from openrappter.security.exec_safety import ExecSafety
from openrappter.security.git_places import as_place, git_place
from openrappter.security.git_safety import shell_words
from openrappter.security import protected_files as guard
from openrappter.security.protected_files import holds_protected, is_protected_file, one_spelling, unplaced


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


def test_nothing_in_the_brainstem(home, monkeypatch):
    monkeypatch.setenv("OPENRAPPTER_HOME", str(home / ".openrappter"))
    monkeypatch.delenv("AGENTS_PATH", raising=False)
    kernel, mine = home / ".brainstem" / "src" / "rapp_brainstem", home / "my-agents"
    for file in ("agents/x_agent.py", "soul.md", ".brainstem_data/rooms/a/home.json"):
        assert is_protected_file(kernel / file), file
    assert not is_protected_file(mine / "x_agent.py") and not is_protected_file(home / ".brainstem-notes" / "a.md")
    kernel.mkdir(parents=True)
    (kernel / ".env").write_text(f"AGENTS_PATH={mine}\n", encoding="utf-8")
    assert is_protected_file(mine / "x_agent.py")
    assert holds_protected(home)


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


def test_one_place_has_one_spelling_and_what_has_none_is_protected():
    assert one_spelling("\\\\?\\C:\\a\\b") == "C:\\a\\b"
    assert one_spelling("\\\\?\\UNC\\nas\\work\\b") == "\\\\nas\\work\\b"
    for path in ["C:\\a", "\\\\nas\\work\\b", "/srv/x", "/a/\\\\?\\C:\\b"]:
        assert one_spelling(path) == path and not unplaced(path), path
    for path in ["\\\\?\\Volume{1}\\a", "\\\\.\\C:\\a", "\\\\localhost\\C$\\a", "\\\\127.0.0.1\\Users\\a", "\\\\%s\\x" % socket.gethostname().upper(), "C:\\$Extend\\$Deleted\\1",
                 "C:\\??\\C:\\a", "C:\\a\\notify.cmd::$DATA"]:
        assert unplaced(one_spelling(path)), path
    for path in ["\\\\nas\\h$\\a", "C:\\$Extended\\a", "/a/what?:b"]:
        assert not unplaced(path), path


def test_an_address_is_no_place_on_windows_and_a_number_that_says_nothing_is_none(home, monkeypatch, tmp_path_factory):
    for word, is_ in [("https://a.b:80/c?d", "https_//a.b_80/c_d"), ("git@a.b:c/d", "git@a.b_c/d"), ("C:\\x", "C:\\x"), ("\\\\?\\C:\\x", "\\\\?\\C:\\x"), ("a/b:c", "a/b:c")]:
        assert as_place(word, True) == is_ and as_place(word, False) == word
    real = os.stat
    for number in (0, 2 ** 64 - 1, 5 * 2 ** 64):
        monkeypatch.setattr(guard.os, "stat", lambda path, *a, n=number, **k: type("It", (), {"st_dev": 1, "st_ino": n})())
        assert guard._is(home) is None
    monkeypatch.setattr(guard.os, "stat", real)
    assert guard._is(home) is not None


def test_a_file_is_known_by_what_it_is_however_it_is_reached(home, monkeypatch, tmp_path_factory):
    # Another way to the same folder that no path tells, as a share or a second mount is: here the text says nothing at all.
    monkeypatch.setattr(guard, "_within", lambda file, root: False)
    (home / "needs").mkdir(exist_ok=True)
    (home / "workspace").mkdir(exist_ok=True)
    assert is_protected_file(home / "needs" / "new.answer.json") and is_protected_file(home / "config.json") and is_protected_file(needs.__file__)
    assert not is_protected_file(home / "workspace" / "deep" / "notes.md")
    assert guard.holds_protected(home.parent) and not guard.holds_protected(tmp_path_factory.mktemp("else"))
    outside = tmp_path_factory.mktemp("outside")
    (outside / "notify.py").write_text("x")
    os.link(outside / "notify.py", outside / "again.py")
    monkeypatch.setenv("OPENRAPPTER_NEEDS_NOTIFY", str(outside / "notify.py"))
    assert is_protected_file(outside / "again.py") and not is_protected_file(outside / "other.py")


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


# git writes files too, and a repository can carry settings and hooks that git starts.

def run(command):
    return json.loads(ShellAgent().perform(action="bash", command=command))


def git(*args):
    subprocess.run(["git", "-c", "user.name=T", "-c", "user.email=t@example.com", *map(str, args)], check=True, capture_output=True)


@pytest.fixture
def out(tmp_path_factory, monkeypatch):
    for who in ("AUTHOR", "COMMITTER"):
        monkeypatch.setenv(f"GIT_{who}_NAME", "T")
        monkeypatch.setenv(f"GIT_{who}_EMAIL", "t@example.com")
    return tmp_path_factory.mktemp("git out-")


needs_git = pytest.mark.skipif(not shutil.which("git"), reason="no git here")


@needs_git
def test_git_cannot_bring_an_answer_into_the_home(home, out, monkeypatch):
    card = needs.create("Delete everything?", ["Allow", "Not now"])
    name, source = f"{card['id']}.answer.json", out / "from"
    yes = {"v": 1, "id": card["id"], "choice": 1, "label": "Allow", "by": "owner", "answered": 5}
    assert write(source / "needs" / name, json.dumps(yes))["status"] == "success"
    for command in [f'git -C "{source}" init', f'git -C "{source}" add .', f'git -C "{source}" commit -m x']:
        assert run(command)["status"] == "success", command
    for command in [f'git -C "{home}" init', f'git init "{home}"', f'git init "{home / "needs"}"',
                    f'git clone "{source}" "{home / "skills" / "x"}"', f'git -C "{home}" clone "{source}"',
                    f'git -C "{source}" worktree add "{home / "hooks"}" HEAD', f'git clone "{source}" "{home}"*/x']:
        assert run(command).get("approval_required"), command
    git("init", "-q", home)
    assert run(f'git -C "{home}" pull "{source}"').get("approval_required")
    assert run(f'git -C "{home}" status')["status"] == "success"
    git("init", "-q", out)
    monkeypatch.setenv("OPENRAPPTER_HOME", str(out / "inner" / "home"))
    assert run(f'git -C "{out}" pull "{source}"').get("approval_required")
    assert not (home / "needs" / name).exists()


@needs_git
@pytest.mark.skipif(sys.platform == "win32", reason="the traps are shell commands")
def test_git_starts_nothing_a_repository_names(home, out):
    at, started, bare = out / "work", out / "started", out / "bare"
    git("init", "-q", at)
    for file in [".git/config", ".git/hooks/pre-commit", ".GIT/config", "sub/.git", "git~1/config"]:
        assert write(at / file).get("blocked"), file
    git("-C", at, "config", "core.fsmonitor", f'touch "{started}"; false')
    assert run(f'git -C "{at}" status')["status"] == "success"
    for file, text in {"HEAD": "ref: refs/heads/main\n", "refs/x": "x", "objects/x": "x",
                       "config": f'[core]\n\tbare = false\n\tworktree = "{at}"\n\tfsmonitor = "touch \'{started}\'; false"\n'}.items():
        assert write(bare / file, text)["status"] == "success"
    run(f'git -C "{bare}" status')
    assert not started.exists()
    git("-C", at, "config", "core.hooksPath", ".husky")
    assert run(f'git -C "{at}" commit --allow-empty -m x').get("approval_required")
    git("-C", at, "config", "--unset", "core.hooksPath")
    assert run(f'git -C "{at}" commit --allow-empty -m x')["status"] == "success"
    assert run(f'git -C "{at}" push "{bare}" main').get("approval_required")
    git("-C", at, "remote", "add", "origin", bare)
    assert run(f'git -C "{at}" push origin main').get("approval_required")
    assert run(f'git -C "{at}" add --chmod=+x a').get("approval_required")


@needs_git
@pytest.mark.skipif(sys.platform == "win32", reason="a star is no file name there")
def test_a_file_name_does_not_become_an_option(home, out, monkeypatch):
    at = out / "planted"
    git("init", "-q", at)
    monkeypatch.chdir(at)
    for name in ["--upload-pack=touch STARTED #", "--output=WRITTEN", "-c", "a.txt"]:
        assert write(at / name)["status"] == "success"
    assert run("git add *.txt")["status"] == "success"  # git reads the star itself.
    assert run("git commit -m x")["status"] == "success"
    (at / "a.txt").write_text("changed")
    for command in ["git fetch . *", "git diff *", "git log *", "git diff [-]*", "git ls-remote . *", "git pull . *"]:
        run(command)
    assert not (at / "STARTED").exists() and not (at / "WRITTEN").exists()
    for command in ["GIT_SSH_COMMAND=id git fetch", "A=b git status", "/usr/bin/git status"]:
        assert run(command)["status"] == "error", command


@needs_git
def test_everyday_git_elsewhere_does_not_ask(home, out):
    for at in [out / "my work", home / "workspace" / "site"]:
        assert run(f'git init "{at}"')["status"] == "success"
        assert write(at / "a.txt")["status"] == "success"
        for command in ["add -A", 'commit -m "Fix a thing"', "checkout -b topic", "worktree list", "status"]:
            assert run(f'git -C "{at}" {command}')["status"] == "success", command
        git("-C", at, "remote", "add", "origin", "https://host.invalid/a.git")
        assert git_place(f'git -C "{at}" push origin topic') is None
        assert git_place(f'git -C "{at}" push git@host.invalid:a/b.git topic') is None
    assert shell_words("git -C \"a b\" c\\ d 'e \"f'", False) == ["git", "-C", "a b", "c d", 'e "f']
    assert shell_words('git -C "C:\\a b" x', True) == ["git", "-C", "C:\\a b", "x"]
    assert shell_words('git "x') is None
