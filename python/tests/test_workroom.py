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
    git(at, "remote", "add", "origin", "https://" + "someone@" + "github.com/Example/Project.git")  # Never asked. The name must not get into a room.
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
    assert json.loads((top / "rooms/one/room.json").read_text())["began"]["src/a.txt"] == "100644 " + git(top, "rev-parse", "main:src/a.txt")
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


@pytest.mark.parametrize("path", ["../out.txt", "/tmp/out.txt", ".git/hooks/post-checkout", "src/.GIT/config", "rooms/two/room.json", "a/../../b", "c:x", "a\\b", "src/con.py", "a.", "e\u0301.txt"])
def test_a_strangers_room_reaches_nothing_outside(top, path):
    with pytest.raises(workroom.No):
        workroom.safe(path)
    begin(top, "one")
    said = json.loads((top / "rooms/one/room.json").read_text())
    (top / "rooms/one/room.json").write_text(json.dumps({**said, "gone": [path]}))
    assert do("load", top.parent / "elsewhere", "one") == 1 and not (top.parent / "elsewhere").exists()


def test_a_room_needs_a_plain_name_and_a_reason(top):
    assert do("open", "a--b", "--who", "a", "--asked", "b", "--serves", "c") == 1
    assert do("open", "../x", "--who", "a", "--asked", "b", "--serves", "c") == 1
    assert do("open", "x", "--who", "a", "--asked", " ", "--serves", "c") == 1
    assert do("open", "x", "--who", "a", "--asked", "b", "--serves", "c") == 0
    assert do("open", "x", "--who", "a", "--asked", "b", "--serves", "c") == 1


def test_a_save_over_somebody_elses_is_refused(top, capsys):
    one = begin(top, "one")
    two = top.parent / "two"
    assert do("load", two, "one") == 0
    (one / "from-one.txt").write_text("1")
    (two / "from-two.txt").write_text("2")
    assert do("save", one) == 0 and do("save", two) == 1
    assert "somebody changed it" in capsys.readouterr().err
    assert (top / "rooms/one/files/from-one.txt").exists() and (two / "from-two.txt").exists()


def test_what_came_off_is_still_in_git_when_the_room_is_gone(top, capsys):
    folder = begin(top, "one")
    (folder / "w.txt").write_text("work")
    assert do("save", folder) == 0
    git(top, "clean", "-fdq")
    capsys.readouterr()
    assert do("unload", folder) == 0
    kept = capsys.readouterr().out.split("refs/workrooms/")[1].split()[0]
    assert git(top, "show", f"refs/workrooms/{kept}:w.txt") == "work"


def test_a_load_that_stops_halfway_mixes_no_rooms(top, monkeypatch):
    folder = begin(top, "one")
    (folder / "one.txt").write_text("1")
    assert do("save", folder) == 0
    other = begin(top, "two")
    (other / "two.txt").write_text("2")
    assert do("save", other) == 0
    real = workroom.git

    def stops(at, *args, **how):
        if args[:3] == ("read-tree", "--reset", "-u") and at == folder and len(calls) == 1:
            real(at, *args, **how)
            raise workroom.No("stopped")
        if args[:3] == ("read-tree", "--reset", "-u"):
            calls.append(1)
        return real(at, *args, **how)

    calls = []
    monkeypatch.setattr(workroom, "git", stops)
    assert do("load", folder, "two") == 1
    monkeypatch.setattr(workroom, "git", real)
    assert do("save", folder) == 1
    assert [f.name for f in (top / "rooms/one/files").iterdir()] == ["one.txt"]


def test_what_only_the_rooms_own_ignore_rule_hides_stays(top):
    folder = begin(top, "one")
    with (folder / ".gitignore").open("a") as f:
        f.write("notes/\n")
    assert do("save", folder) == 0
    (folder / "notes").mkdir()
    (folder / "notes/n.txt").write_text("precious")
    assert do("unload", folder) == 1 and (folder / "notes/n.txt").read_text() == "precious"


def test_what_git_ignores_is_named_and_what_was_saved_before_stays(top, capsys):
    folder = begin(top, "one")
    (folder / "out").mkdir()
    (folder / "out/x").write_text("x")
    (folder / "installed").mkdir()
    (folder / "installed/y").write_text("y")
    assert do("save", folder) == 0 and "git ignores it: installed/" in capsys.readouterr().out
    (top / ".gitignore").write_text("installed/\nout/\n")
    commit(top, "main ignores it now")
    assert do("load", folder, "one") == 0 and do("save", folder) == 0
    assert (top / "rooms/one/files/out/x").exists()
    assert do("unload", folder) == 0 and not (folder / "out").exists()


def test_a_commit_of_its_own_is_no_save(top):
    folder = begin(top, "one")
    (folder / "w.txt").write_text("w")
    commit(folder, "in the folder")
    assert do("save", folder) == 1 and (folder / "w.txt").exists()
    git(folder, "reset", "-q", "--soft", "main")
    assert do("save", folder) == 0 and do("unload", folder) == 0 and not (folder / "w.txt").exists()


def test_main_moving_while_it_loads_changes_nothing(top, monkeypatch):
    begin(top, "one")
    real = workroom.lay

    def moves(*args):
        (top / "later.txt").write_text("later")
        commit(top, "main moves")
        return real(*args)

    monkeypatch.setattr(workroom, "lay", moves)
    folder = top.parent / "again"
    assert do("load", folder, "one") == 0
    (folder / "w.txt").write_text("w")
    assert do("save", folder) == 0
    assert json.loads((top / "rooms/one/room.json").read_text())["gone"] == []


def test_deleted_on_both_sides_and_a_file_that_becomes_a_folder(top):
    folder = begin(top, "one")
    (folder / "src/b.txt").unlink()
    (folder / "run.sh").unlink()
    (folder / "run.sh").mkdir()
    (folder / "run.sh/x").write_text("x")
    assert do("save", folder) == 0
    (top / "src/b.txt").unlink()
    commit(top, "gone there too")
    assert do("load", folder, "one") == 0 and (folder / "run.sh/x").exists() and do("unload", folder) == 0
    assert (folder / "run.sh").is_file()


def test_a_file_and_a_folder_in_one_place_and_a_broken_room_are_named(top, capsys):
    for name, path in (("one", "thing"), ("two", "thing/y")):
        folder = begin(top, name)
        (folder / path).parent.mkdir(exist_ok=True)
        (folder / path).write_text("x")
        assert do("save", folder) == 0
    (top / "rooms/bad").mkdir()
    (top / "rooms/bad/room.json").write_text("{")
    capsys.readouterr()
    assert do("clash") == 1
    out = capsys.readouterr().out
    assert "bad: The room.json" in out and "one and two" in out and "2 place(s)" in out
    assert do("list") == 0 and "one: make it so" in capsys.readouterr().out
    assert do("load", top.parent / "both", "one", "two") == 1 and not (top.parent / "both").exists()


def test_names_that_differ_only_in_case_are_refused(top):
    begin(top, "one")
    at = top / "rooms/one/files/SRC"
    at.mkdir(parents=True)
    (at / "a.txt").write_text("x")
    assert do("load", top.parent / "elsewhere", "one") == 1 and not (top.parent / "elsewhere").exists()


@pytest.mark.skipif(os.name == "nt", reason="Windows has no such bit")
def test_a_program_that_no_longer_is_one(top):
    folder = begin(top, "one")
    (folder / "run.sh").chmod(0o644)
    (folder / "src/b.txt").write_text("b two\n")
    assert do("save", folder) == 0 and do("unload", folder) == 0
    (top / "src/b.txt").chmod(0o755)
    commit(top, "main makes a program of the other")
    assert do("load", folder, "one") == 0
    assert not os.access(folder / "run.sh", os.X_OK) and os.access(folder / "src/b.txt", os.X_OK)


@pytest.mark.skipif(os.name == "nt", reason="Links need rights there")
@pytest.mark.parametrize("which", ["files", "."])
def test_a_room_that_is_a_link_is_refused(top, which):
    begin(top, "one")
    outside = top.parent / "outside"
    outside.mkdir()
    (outside / "secret").write_text("s")
    at = top / "rooms/one"
    if which == ".":
        at.rename(outside / "one")
        at.symlink_to(outside / "one")
    else:
        (at / "files").symlink_to(outside)
    assert do("load", top.parent / "elsewhere", "one") == 1 and not (top.parent / "elsewhere").exists()
    assert (outside / "secret").exists()


def test_line_ends_made_for_windows_are_no_change(top):
    folder = begin(top, "one")
    edit(folder / "src/a.txt", "line 3\n", "line three\n")
    assert do("save", folder) == 0
    git(top, "config", "core.autocrlf", "true")
    f = top / "rooms/one/files/src/a.txt"
    f.write_bytes(f.read_bytes().replace(b"\n", b"\r\n"))
    edit(top / "src/a.txt", "line 17\n", "line seventeen\n")
    commit(top, "main goes on")
    assert do("clash", "one") == 0


def test_a_room_can_travel_as_rapp_1_has_it(top):
    folder = begin(top, "one")
    first = (top / "rooms/one/rappid.json").read_text()
    (folder / "new.sh").write_text("#!/bin/sh\n")
    git(folder, "add", "--chmod=+x", "-N", "new.sh")
    (folder / "new.sh").chmod(0o755)
    assert do("save", folder) == 0
    said = json.loads((top / "rooms/one/room.json").read_text())
    assert said["source"] == {"repository": "https://github.com/Example/Project", "object_format": "sha1",
                              "commit": git(top, "rev-parse", "main"), "tree": git(top, "rev-parse", "main^{tree}")}
    assert (top / "rooms/one/rappid.json").read_text() == first
    who = json.loads(first)
    assert who["schema"] == "rapp/1" and workroom.RAPPID.match(who["rappid"]) and who["rappid"].startswith("rappid:@example/one:")
    if os.name != "nt":
        assert said["mode"] == {"new.sh": "100755"}
        (top / "rooms/one/files/new.sh").chmod(0o644)  # What an egg does to it.
        assert do("unload", folder) == 0 and do("load", folder, "one") == 0 and os.access(folder / "new.sh", os.X_OK)


def test_without_a_repository_that_others_can_find_no_room_is_opened(top):
    git(top, "remote", "remove", "origin")
    assert do("open", "one", "--who", "a", "--asked", "b", "--serves", "c") == 1 and not (top / "rooms").exists()
