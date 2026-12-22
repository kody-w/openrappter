from concurrent.futures import ThreadPoolExecutor
from io import StringIO
import json
import shlex
import stat
import subprocess
import sys
import time

import pytest

from openrappter import needs


@pytest.fixture(autouse=True)
def folder(tmp_path, monkeypatch):
    path = tmp_path / "needs"
    monkeypatch.setenv("OPENRAPPTER_NEEDS_DIR", str(path))
    return path


def test_cards(folder):
    card = needs.create("Proceed?", [{"label": "Yes", "rec": True, "action": "allow"},
                                     {"label": "No"}], id="z.1", ctx="Build")
    other = needs.create("Next?", ["OK"], id="a")
    assert stat.S_IMODE(folder.stat().st_mode) == 0o700
    assert stat.S_IMODE((folder / "z.1.json").stat().st_mode) == 0o600
    assert needs.get("z.1") == card
    assert other["opts"] == [{"label": "OK"}]
    assert needs.format_card_text(card) == "Proceed?\nBuild\n1. Yes (recommended)\n2. No\nReply with a number."
    (folder / "broken.json").write_text("{")
    (folder / "bad.json").write_text('{"v":1,"id":"bad","opts":[]}')
    assert needs.list_open() == [card, other]
    reply = needs.answer("z.1", 1, "imessage")
    assert reply == {"v": 1, "id": "z.1", "choice": 1, "label": "Yes", "action": "allow",
                     "by": "imessage", "answered": reply["answered"]}
    assert needs.read_answer("z.1") == needs.wait("z.1", 0) == reply
    assert stat.S_IMODE((folder / "z.1.answer.json").stat().st_mode) == 0o600
    assert needs.list_open() == [other]


def test_first_answer_wins():
    cid = needs.create("Choose", ["A", "B"])["id"]

    def attempt(choice):
        try:
            return needs.answer(cid, choice, "cli")
        except needs.NeedClosed:
            return None

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(attempt, [1, 2]))
    assert results.count(None) == 1
    assert needs.read_answer(cid) in [r for r in results if r]


def test_answer_filename_collision():
    needs.create("First", ["OK"], id="card")
    with pytest.raises(needs.NeedError):
        needs.create("Second", ["OK"], id="card.answer")
    assert needs.prune(0) == 0
    needs.withdraw("card")
    second = needs.create("Second", ["OK"], id="card.answer")
    assert needs.prune(0) == 0
    assert needs.list_open() == [second]


def test_closed():
    needs.create("Expired", ["OK"], id="expired", ttl=-1)
    needs.create("Withdrawn", ["OK"], id="gone")
    needs.withdraw("gone")
    assert needs.get("gone") is None
    assert needs.list_open() == []
    for cid in ("expired", "gone", "missing"):
        with pytest.raises(needs.NeedClosed):
            needs.answer(cid, 1, "cli")
        assert needs.wait(cid, 1) is None


def test_prune(monkeypatch):
    now = time.time()
    monkeypatch.setattr(time, "time", lambda: now - 8 * 86400)
    for cid in ("answered", "withdrawn", "open"):
        needs.create("Old", ["OK"], id=cid)
    needs.create("Expired", ["OK"], id="expired", ttl=10)
    needs.answer("answered", 1, "cli")
    needs.answer("withdrawn", 1, "cli")
    needs.withdraw("withdrawn")
    monkeypatch.setattr(time, "time", lambda: now)
    needs.create("Recent", ["OK"], id="recent", ttl=-1)
    assert needs.prune() == 3
    assert needs.get("open") and needs.get("recent")
    assert not needs.get("answered") and not needs.get("expired")
    assert not needs.read_answer("answered") and not needs.read_answer("withdrawn")
    assert needs.prune() == 0


@pytest.mark.parametrize("cid", ["", "../x", "a/b", "a\n", "a" * 81])
def test_bad_id(cid):
    with pytest.raises(ValueError):
        needs.create("Test", ["OK"], id=cid)
    with pytest.raises(ValueError):
        needs.read_answer(cid)


def test_options():
    for opts in ([], ["a"] * 10, [{}]):
        with pytest.raises(ValueError):
            needs.create("Bad", opts)
    cid = needs.create("Valid", ["a"] * 9)["id"]
    for choice in (0, -1, 10, True, 1.5):
        with pytest.raises(ValueError):
            needs.answer(cid, choice, "cli")
    assert needs.answer(cid, 9, "cli")["choice"] == 9


def hook(monkeypatch, **event):
    monkeypatch.setattr(sys, "stdin", StringIO(json.dumps({"cwd": "/tmp/project", **event})))
    needs.main(["claude-hook"])


@pytest.mark.parametrize("choice", [1, 2, 3])
def test_permission(monkeypatch, capsys, choice):
    monkeypatch.setattr(needs, "HOOK_TIMEOUT", 3)
    suggestions = [{"type": "addRules", "behavior": "allow"}]

    def respond():
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            cards = needs.list_open()
            if cards:
                card = cards[0]
                assert card["title"] == "Claude Code in project wants to run Bash"
                assert card["ctx"] == "pwd" and card["source"] == "claude-code"
                assert [o["label"] for o in card["opts"]] == ["Allow once", "No", "Always"]
                return needs.answer(card["id"], choice, "cli")
            time.sleep(0.01)
        pytest.fail("Permission card never appeared")

    with ThreadPoolExecutor(1) as pool:
        pending = pool.submit(respond)
        hook(monkeypatch, hook_event_name="PermissionRequest", tool_name="Bash",
             tool_input={"command": "pwd"}, permission_suggestions=suggestions)
        pending.result()
    decision = {1: {"behavior": "allow"},
                2: {"behavior": "deny", "message": "The user said no from OpenRappter."},
                3: {"behavior": "allow", "updatedPermissions": suggestions}}[choice]
    assert json.loads(capsys.readouterr().out) == {
        "hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": decision}}


@pytest.mark.parametrize("notification", ["idle_prompt", "agent_needs_input", "elicitation_dialog"])
def test_notification(monkeypatch, capsys, notification):
    hook(monkeypatch, hook_event_name="Notification", notification_type=notification, message="Hi")
    card, = needs.list_open()
    assert card["title"].endswith("waiting for you") and card["ctx"] == "Hi"
    assert card["opts"] == [{"label": "Seen", "rec": True}]
    assert not capsys.readouterr().out


def test_stop(monkeypatch, capsys):
    hook(monkeypatch, hook_event_name="Notification", notification_type="other")
    hook(monkeypatch, hook_event_name="Stop", stop_hook_active=True)
    assert not needs.list_open()
    hook(monkeypatch, hook_event_name="Stop", last_assistant_message="All\ndone")
    card, = needs.list_open()
    assert card["title"].endswith("finished") and card["ctx"] == "All done"
    assert card["opts"][0]["label"] == "OK"
    assert not capsys.readouterr().out


def test_timeout_and_malformed(monkeypatch, capsys, folder):
    monkeypatch.setattr(needs, "HOOK_TIMEOUT", 0.01)
    hook(monkeypatch, hook_event_name="PermissionRequest", tool_name="Read")
    for raw in ("", "{", "null", "[]", '{"hook_event_name":"Stop","last_assistant_message":1}'):
        monkeypatch.setattr(sys, "stdin", StringIO(raw))
        needs.main(["claude-hook"])
    assert not list(folder.iterdir())
    assert capsys.readouterr() == ("", "")


def test_installer(tmp_path, capsys):
    settings = tmp_path / "settings.json"
    backup = tmp_path / "settings.json.bak"
    args = ["install-claude-hook", "--settings", str(settings)]
    existing = {"matcher": "Bash", "hooks": [{"type": "command", "command": "other"}]}
    original = json.dumps({"theme": "dark", "hooks": {"Stop": [existing], "Other": []}})
    settings.write_text(original)
    needs.main([*args, "--dry-run"])
    preview = json.loads(capsys.readouterr().out)
    assert settings.read_text() == original and not backup.exists()
    needs.main(args)
    needs.main(args)
    assert backup.read_text() == original
    assert json.loads(settings.read_text()) == preview
    assert preview["theme"] == "dark" and preview["hooks"]["Other"] == []
    command = f"{shlex.quote(sys.executable)} -m openrappter.needs claude-hook"
    for kind in ("Stop", "PermissionRequest", "Notification"):
        before = [existing] if kind == "Stop" else []
        assert preview["hooks"][kind] == before + [{"hooks": [{"type": "command", "command": command}]}]


def test_cli():
    def run(*args):
        return subprocess.check_output([sys.executable, "-m", *args], text=True).strip()

    cid = run("openrappter.needs", "create", "--title", "Ready?", "--opt", "Go", "--opt", "Wait")
    assert run("openrappter.cli", "needs", "list") == f"{cid}\tReady?"
    assert "2. Wait" in run("openrappter.needs", "show", cid)
    assert json.loads(run("openrappter.cli", "needs", "answer", cid, "2"))["by"] == "cli"
    assert run("openrappter.needs", "prune") == "0"


def test_archived_answer_still_counts(folder):
    opts = [{"label": "Yes, fold", "action": "fold"}, {"label": "Use it there only"}, {"label": "Never"}]
    archive = folder / "archive"

    def file(id):
        archive.mkdir(exist_ok=True)
        (folder / f"{id}.json").rename(archive / f"{id}.json")
        if (folder / f"{id}.answer.json").exists():
            (folder / f"{id}.answer.json").rename(archive / f"{id}.answer.json")

    card = needs.create("Absorb material from someone?", opts, id="owner-1")
    reply = needs.answer("owner-1", 3, "owner")
    file("owner-1")
    assert needs.read_answer("owner-1") == needs.wait("owner-1", 0) == {
        "v": 1, "id": "owner-1", "choice": 3, "label": "Never", "by": "owner", "answered": reply["answered"]}
    # Raised again before the asker read the answer: it is not open.
    needs.create("Absorb material from someone?", opts, id="owner-1")
    assert needs.list_open() == []

    needs.create("RAPPTER-1 holds 40 things", opts, id="fold-1")
    file("fold-1")
    write = lambda value: (archive / "fold-1.answer.json").write_text(json.dumps(value))
    write({"v": 1, "id": "fold-1", "choice": 1, "answered": 5, "by": "imessage"})
    assert needs.read_answer("fold-1") == {"v": 1, "id": "fold-1", "choice": 1, "label": "Yes, fold",
                                           "action": "fold", "by": "imessage", "answered": 5}
    for bad in [
        # An assistant's label is not the owner's approval: a fold can install code.
        {"id": "fold-1", "label": "Yes, fold", "answered": 5, "by": "copilot", "note": "Checked"},
        {"v": None, "id": "fold-1", "choice": 1, "answered": 5}, {"id": "fold-1", "label": "Yes", "answered": 5},
        {"id": "fold-1", "choice": 4, "answered": 5}, {"id": "fold-1", "choice": 0, "answered": 5},
        {"id": "fold-1", "choice": "1", "answered": 5}, {"id": "fold-1", "choice": True, "answered": 5},
        {"id": "fold-1", "choice": 2, "label": "Never", "answered": 5}, {"id": "other", "choice": 1, "answered": 5},
        {"id": "fold-1", "choice": 1}, {"id": "fold-1", "note": "Looks fine, go ahead", "answered": 5},
    ]:
        write({"v": 1, **bad})
        assert needs.read_answer("fold-1") is None
    # An answer in place always wins over an archived one.
    needs.create("RAPPTER-1 holds 40 things", opts, id="fold-1")
    write({"v": 1, "id": "fold-1", "choice": 1, "answered": 5})
    assert needs.list_open() == []
    assert needs.answer("fold-1", 2, "imessage")["choice"] == 2
    assert needs.read_answer("fold-1")["by"] == "imessage"


@pytest.mark.parametrize("choice", [1, 1.0])
def test_a_numbered_choice_always_closes_a_card(folder, choice):
    card = needs.create("Update?", ["Update", "Later"])
    (folder / f"{card['id']}.answer.json").write_text(json.dumps({"v": 1, "id": card["id"], "choice": choice}))
    assert needs.list_open() == []
    # As it was written: who acts on an approval asks for a whole number, and 1.0 is none.
    assert type(needs.read_answer(card["id"])["choice"]) is type(choice)
    with pytest.raises(needs.NeedClosed):
        needs.answer(card["id"], 2, "owner")


@pytest.mark.parametrize("broken", ["folder", "locked", "[" * 100000], ids=["folder", "locked", "deep"])
def test_an_answer_that_cannot_be_read_closes_only_its_own_card(folder, broken):
    card, other = needs.create("Update?", ["Yes"]), needs.create("Other?", ["Yes"])
    path = folder / f"{card['id']}.answer.json"
    path.mkdir() if broken == "folder" else path.write_text(broken)
    if broken == "locked":
        path.chmod(0)
    assert [c["id"] for c in needs.list_open()] == [other["id"]]


def test_a_note_need_not_be_an_object(folder):
    card = needs.create("Update?", ["Update", "Later"])
    (folder / f"{card['id']}.answer.json").write_text('"Update, says copilot"')
    assert [c["id"] for c in needs.list_open()] == [card["id"]]
    assert needs.answer(card["id"], 2, "owner")["choice"] == 2


@pytest.mark.parametrize("words", [{"label": "Update"}, {"choice": "Update"}, {"v": 1, "choice": True}])
def test_words_that_are_no_answer_neither_close_nor_block_a_card(folder, words):
    card = needs.create("Update?", ["Update", "Later"])
    note = folder / f"{card['id']}.answer.json"
    note.write_text(json.dumps({"id": card["id"], **words, "by": "copilot", "answered": 1}))
    assert [c["id"] for c in needs.list_open()] == [card["id"]]
    assert needs.read_answer(card["id"]) is None
    assert needs.answer(card["id"], 2, "owner")["choice"] == 2
    assert needs.read_answer(card["id"])["by"] == "owner"
    assert needs.list_open() == []
    kept, = folder.glob(f"{card['id']}.note-*.txt")
    assert "copilot" in kept.read_text()
    with pytest.raises(needs.NeedClosed):
        needs.answer(card["id"], 1, "late")
    other = needs.create("Other?", ["Yes"])
    (folder / f"{other['id']}.answer.json").write_text('{"v":1,"id"')
    assert needs.list_open() == []
    with pytest.raises(needs.NeedClosed):
        needs.answer(other["id"], 1, "owner")
