"""Rooms over a repository made for the test, with the real git."""

import importlib.util
import json
import os
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "workroom.py"
spec = importlib.util.spec_from_file_location("workroom", SCRIPT)
workroom = importlib.util.module_from_spec(spec)
spec.loader.exec_module(workroom)


@pytest.fixture
def top(tmp_path, monkeypatch):
    for key in [k for k in os.environ if k.startswith("GIT_")]:
        monkeypatch.delenv(key)
    for key in ("AUTHOR", "COMMITTER"):
        monkeypatch.setenv(f"GIT_{key}_NAME", "t")
        monkeypatch.setenv(f"GIT_{key}_EMAIL", "t@example.invalid")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", os.devnull)
    at = tmp_path / "project"
    at.mkdir()
    git(at, "init", "-q", "-b", "main")
    (at / "src").mkdir()
    (at / "src/a.txt").write_text("".join(f"line {n}\n" for n in range(20)))
    (at / "src/b.txt").write_text("b\n")
    (at / "run.sh").write_text("#!/bin/sh\n")
    (at / "run.sh").chmod(0o755)
    (at / ".gitignore").write_text("installed/\n")
    commit(at, "start")
    monkeypatch.chdir(at)
    return at


def git(at, *args):
    return subprocess.run(["git", "-C", str(at), *args], check=True, capture_output=True, text=True).stdout.strip()


def commit(at, said):
    git(at, "add", "-A")
    git(at, "commit", "-qm", said)


def do(*args):
    return workroom.main(["--base", "main", *map(str, args)])


def begin(top, name):
    assert do("open", name, "--who", "an AI", "--asked", "make it so", "--serves", "Just ask") == 0
    folder = top.parent / name
    assert do("load", folder, name) == 0
    return folder


def edit(f, old, new):
    text = f.read_text()
    assert old in text
    f.write_text(text.replace(old, new))


def test_work_goes_into_the_room_and_main_stays_as_it_is(top):
    folder = begin(top, "one")
    edit(folder / "src/a.txt", "line 3\n", "line three\n")
    (folder / "new").mkdir()
    (folder / "new/c.txt").write_text("c\n")
    (folder / "src/b.txt").unlink()
    assert do("save", folder) == 0
    assert (top / "rooms/one/files/new/c.txt").read_text() == "c\n"
    said = json.loads((top / "rooms/one/room.json").read_text())
    assert said["gone"] == ["src/b.txt"] and said["began"]["new/c.txt"] is None and said["asked"] == "make it so"
    assert git(top, "status", "--porcelain") == "?? rooms/"
    assert do("unload", folder) == 0
    assert git(folder, "status", "--porcelain") == "" and (folder / "src/b.txt").exists() and not (folder / "new").exists()
    assert do("load", folder, "one") == 0
    assert "line three" in (folder / "src/a.txt").read_text() and not (folder / "src/b.txt").exists()


def test_what_isnt_saved_is_never_thrown_away(top, capsys):
    folder = begin(top, "one")
    (folder / "mine.txt").write_text("mine")
    assert do("unload", folder) == 1 and do("load", folder, "one") == 1
    assert "mine.txt" in capsys.readouterr().err and (folder / "mine.txt").read_text() == "mine"


def test_only_a_folder_that_load_made_is_ever_cleaned(top):
    (top / "precious.txt").write_text("x")
    assert do("unload", top) == 1 and do("load", top, "one") == 1 and do("unload", top / "src") == 1
    begin(top, "one")
    assert (top / "precious.txt").exists() and do("unload", top) == 1 and do("unload", top.parent / "one" / "src") == 1


def test_what_a_folder_installed_for_itself_stays(top):
    folder = begin(top, "one")
    (folder / "installed").mkdir()
    (folder / "installed/x").write_text("x")
    assert do("unload", folder) == 0 and do("load", folder, "one") == 0 and (folder / "installed/x").exists()


def test_main_goes_on_and_the_room_follows(top):
    folder = begin(top, "one")
    edit(folder / "src/a.txt", "line 3\n", "line three\n")
    assert do("save", folder) == 0
    edit(top / "src/a.txt", "line 17\n", "line seventeen\n")
    commit(top, "main goes on, and has the room")
    assert do("load", folder, "one") == 0
    text = (folder / "src/a.txt").read_text()
    assert "line three" in text and "line seventeen" in text
    assert do("save", folder) == 0
    assert json.loads((top / "rooms/one/room.json").read_text())["began"]["src/a.txt"] == git(top, "rev-parse", "main:src/a.txt")
    assert do("unload", folder) == 0 and (folder / "rooms/one/room.json").exists()


def test_two_rooms_together_or_a_word_about_where_not(top, capsys):
    one, two, three = (begin(top, name) for name in ("one", "two", "three"))
    edit(one / "src/a.txt", "line 3\n", "line three\n")
    edit(two / "src/a.txt", "line 17\n", "line seventeen\n")
    edit(three / "src/a.txt", "line 3\n", "line drei\n")
    for folder in (one, two, three):
        assert do("save", folder) == 0
    both = top.parent / "both"
    assert do("load", both, "one", "two") == 0
    text = (both / "src/a.txt").read_text()
    assert "line three" in text and "line seventeen" in text
    assert do("save", both) == 1  # Whose work would it be?
    capsys.readouterr()
    assert do("clash") == 1
    out = capsys.readouterr().out
    assert "one and three both change src/a.txt" in out or "three and one both change src/a.txt" in out
    assert "3 room(s), 1 place(s)" in out
    assert do("load", top.parent / "none", "one", "three") == 1 and not (top.parent / "none").exists()


def test_a_file_taken_away_here_and_changed_there_is_said(top):
    folder = begin(top, "one")
    (folder / "src/b.txt").unlink()
    assert do("save", folder) == 0
    (top / "src/b.txt").write_text("b two\n")
    commit(top, "changed there")
    assert do("clash", "one") == 1


@pytest.mark.skipif(os.name == "nt", reason="Windows has no such bit")
def test_a_program_stays_a_program(top):
    folder = begin(top, "one")
    edit(folder / "run.sh", "sh\n", "sh\necho\n")
    assert do("save", folder) == 0 and do("unload", folder) == 0 and do("load", folder, "one") == 0
    assert os.access(folder / "run.sh", os.X_OK) and git(folder, "diff", "--summary") == ""


@pytest.mark.parametrize("path", ["../out.txt", "/tmp/out.txt", ".git/hooks/post-checkout", "src/.GIT/config", "rooms/two/room.json", "a/../../b", "c:x", "a\\b"])
def test_a_strangers_room_reaches_nothing_outside(top, path):
    with pytest.raises(workroom.No):
        workroom.safe(path)
    begin(top, "one")
    said = json.loads((top / "rooms/one/room.json").read_text())
    (top / "rooms/one/room.json").write_text(json.dumps({**said, "gone": [path]}))
    assert do("load", top.parent / "elsewhere", "one") == 1 and not (top.parent / "elsewhere").exists()


def test_a_room_needs_a_plain_name_and_a_reason(top):
    assert do("open", "../x", "--who", "a", "--asked", "b", "--serves", "c") == 1
    assert do("open", "x", "--who", "a", "--asked", " ", "--serves", "c") == 1
    assert do("open", "x", "--who", "a", "--asked", "b", "--serves", "c") == 0
    assert do("open", "x", "--who", "a", "--asked", "b", "--serves", "c") == 1
