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


def test_a_number_answers_the_later_of_two_announced_in_the_same_moment(service, monkeypatch):
    # list_open sorts by age; try both orders, or the first card of a tie would win by luck.
    first = needs.create("First", ["Yes", "No"])
    second = needs.create("Second", ["Yes", "No"])
    service._announce_needs()
    service._announced = {first["id"]: 1_000, second["id"]: 1_000}
    in_order = needs.list_open
    monkeypatch.setattr(needs, "list_open", lambda: in_order()[::-1])
    assert max(needs.list_open(), key=service._announcement_order)["id"] == second["id"]
    monkeypatch.setattr(needs, "list_open", in_order)
    assert service.process_message(owner_message(text="1")) == "replied"
    assert needs.read_answer(second["id"])["choice"] == 1
    assert needs.read_answer(first["id"]) is None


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


def test_owner_approves_a_flurry_with_one_reply(service):
    first = needs.create("First", ["Allow", "Not now"])
    second = needs.create("Second", ["Yes", "Use it there", "Never"])
    wipe = needs.create("Delete the old copies?", ["Delete", "Keep"], card_class="delete")
    service._announce_needs()
    unseen = needs.create("Not announced", ["Yes", "No"])
    assert service.process_message(owner_message(text="Approve all")) == "replied"
    assert needs.read_answer(first["id"])["choice"] == 1
    assert (needs.read_answer(second["id"])["label"], needs.read_answer(second["id"])["by"]) == ("Yes", "imessage")
    assert needs.read_answer(wipe["id"]) is None
    assert needs.read_answer(unseen["id"]) is None
    reply = service.supervisor.requests[-1][1]["text"]
    assert "✓ First: Allow" in reply and "✓ Second: Yes" in reply
    assert reply.endswith("Still needs its own reply: Delete the old copies?")
    service.chat_runner.assert_not_called()


@pytest.mark.parametrize("text", ["all 3", "3 all", "ALL 3."])
def test_all_with_a_number_chooses_it_where_it_exists(service, text):
    two = needs.create("Two options", ["Allow", "Not now"])
    three = needs.create("Three options", ["Yes", "There only", "Never"])
    service._announce_needs()
    service.process_message(owner_message(text=text))
    assert needs.read_answer(three["id"])["label"] == "Never"
    assert needs.read_answer(two["id"]) is None
    assert service.supervisor.requests[-1][1]["text"].endswith("Still needs its own reply: Two options")


def test_all_without_a_card_or_in_a_group_or_inside_a_sentence_answers_nothing(service):
    assert service.process_message(owner_message(text="all")) == "replied"
    assert service.chat_runner.call_args.args[0] == "all"
    card = needs.create("Question", ["Yes", "No"])
    service._announce_needs()
    service.process_message(group_message(text="@rappter all"))
    service.process_message(owner_message(text="are these all mine?"))
    assert needs.read_answer(card["id"]) is None


def test_the_all_hint_is_sent_only_when_more_than_one_card_waits(service):
    needs.create("First", ["Yes", "No"])
    service._announce_needs()
    assert "all" not in service.supervisor.requests[-1][1]["text"]
    needs.create("Second", ["Yes", "No"])
    service._announce_needs()
    assert service.supervisor.requests[-1][1]["text"].endswith('Or reply "all" to choose 1 on every open card.')
