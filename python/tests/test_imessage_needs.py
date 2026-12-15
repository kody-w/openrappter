import threading
import time
from unittest.mock import Mock

import pytest

from openrappter import needs
from openrappter.imessage.rpc import ImsgRpcNotSent
from openrappter.imessage.service import IMessageService
from .test_imessage_core import FakeSupervisor, config, group_message, owner_message


@pytest.fixture
def service(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENRAPPTER_NEEDS_DIR", str(tmp_path / "needs"))
    return IMessageService(
        config(tmp_path),
        supervisor=FakeSupervisor(),
        chat_runner=Mock(return_value={"response": "brainstem"}),
    )


def test_owner_answers_last_open_announcement_once(service, monkeypatch):
    first = needs.create("First", ["Yes", "No"])
    second = needs.create("Second", ["Yes", "No"])
    service._announce_needs()
    newest = needs.create("Not announced", ["Yes", "No"])
    message = owner_message(text=" 2 ")
    send = service.supervisor.request
    monkeypatch.setattr(service.supervisor, "request", Mock(side_effect=ImsgRpcNotSent()))
    assert service.process_message(message) == "send_not_sent"
    monkeypatch.setattr(service.supervisor, "request", send)
    assert service.process_message(message) == "replied"
    assert service.process_message(message) == "duplicate"
    answer = needs.read_answer(second["id"])
    assert (answer["choice"], answer["by"]) == (2, "imessage")
    assert service.supervisor.requests[-1][1]["text"].endswith("✓ Second: No")
    assert needs.read_answer(first["id"]) is None
    assert needs.read_answer(newest["id"]) is None
    service.chat_runner.assert_not_called()


def test_group_number_does_not_answer(service):
    card = needs.create("Question", ["Yes", "No"])
    assert service.process_message(group_message(text="@rappter 2")) == "replied"
    assert needs.read_answer(card["id"]) is None
    assert service.chat_runner.call_args.args[0] == "2"


def test_number_without_card_goes_to_brainstem(service):
    assert service.process_message(owner_message(text="2")) == "replied"
    assert service.chat_runner.call_args.args[0] == "2"


def test_unannounced_card_is_not_answered_by_a_bare_number(service, monkeypatch):
    needs.create("Never texted", ["Yes", "No"])
    answer = Mock()
    monkeypatch.setattr(needs, "answer", answer)
    service.process_message(owner_message(text="1"))
    answer.assert_not_called()
    service.chat_runner.assert_called_once()


def test_owner_answers_latest_announced_and_closed_race(service, monkeypatch):
    older = needs.create("Older", ["Yes", "No"])
    newest = needs.create("Newest", ["Yes", "No"])
    (needs.needs_dir() / f"{older['id']}.imessage").touch()
    time.sleep(0.01)
    (needs.needs_dir() / f"{newest['id']}.imessage").touch()
    answer = Mock(side_effect=needs.NeedClosed())
    monkeypatch.setattr(needs, "answer", answer)
    assert service.process_message(owner_message(text="1")) == "replied"
    answer.assert_called_once_with(newest["id"], 1, by="imessage")
    assert service.supervisor.requests[-1][1]["text"].endswith("That one was already answered.")
    service.chat_runner.assert_not_called()


def test_announcement_once_across_restart_and_echo(service, monkeypatch):
    stale = needs.create("Old", ["Yes"])
    card = needs.create("Question", ["Yes", "No"], ctx="Details")
    stale["created"] = time.time() - 901
    monkeypatch.setattr(needs, "list_open", lambda: [stale, card])
    service._announce_needs()
    service._announce_needs()
    text = needs.format_card_text(card)
    assert len(service.supervisor.requests) == 1
    method, params, _ = service.supervisor.requests[0]
    assert method == "send"
    assert params == {"chat_id": 1, "text": text, "service": "imessage"}
    marker = needs.needs_dir() / f"{card['id']}.imessage"
    assert marker.stat().st_mode & 0o777 == 0o600
    restarted = IMessageService(service.config, supervisor=FakeSupervisor())
    restarted._announce_needs()
    assert restarted.supervisor.requests == []
    echo = owner_message(guid="BOT-GUID", text=text)
    assert restarted.process_message(echo) == "outbound_echo"


def test_announcer_starts_and_stops_with_service(service, monkeypatch):
    needs.create("Question", ["Yes", "No"])
    sent = threading.Event()
    request = service.supervisor.request

    def send(*args, **kwargs):
        result = request(*args, **kwargs)
        sent.set()
        return result

    monkeypatch.setattr(service, "preflight", lambda: {"ok": True})
    monkeypatch.setattr(service.supervisor, "request", send)
    service.start()
    try:
        assert sent.wait(3)
    finally:
        service.stop()
    assert not service._announcer.is_alive()
