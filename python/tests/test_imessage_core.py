import io
import json
import multiprocessing
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from openrappter.agents.context_memory_agent import ContextMemoryAgent
from openrappter.agents.manage_memory_agent import ManageMemoryAgent
from openrappter.imessage.config import ConfigError, IMessageConfig
from openrappter.imessage.service import IMessageService
from openrappter.imessage.state import IMessageState
from openrappter.imessage.rpc import ImsgRpcAmbiguous, ImsgRpcError, ImsgRpcNotSent, ImsgRpcTimeout
from openrappter.imessage.cli import _carrier


OWNER = "+15550000001"
FRIEND = "+15550000002"


def _memory_process_write(path, index):
    agent = ManageMemoryAgent()
    agent.memory_file = Path(path)
    agent.perform(content=f"process fact {index}")


class FakeSupervisor:
    def __init__(self):
        self.requests = []
        self.is_ready = True
        self.restart_count = 0
        self.last_error = None
        self.send_guid = "BOT-GUID"
        self.restart_calls = 0
        self.chats = []

    def start(self):
        return None

    def stop(self):
        return None

    def request(self, method, params=None, timeout=None):
        self.requests.append((method, dict(params or {}), timeout))
        if method == "send":
            return {"ok": True, "guid": self.send_guid}
        if method == "watch.subscribe":
            return {"subscription": 1}
        if method == "chats.list":
            return {"chats": list(self.chats)}
        return {}

    def restart(self):
        self.restart_calls += 1


def config(tmp_path, **overrides):
    values = {
        "rappter_instance_id": "rappter-test",
        "account_id": "account-test",
        "owner_handles": [OWNER],
        "owner_chat_ids": ["1", "iMessage;-;self"],
        "allowed_dm_handles": [FRIEND],
        "allowed_group_chat_ids": ["42", "iMessage;+;group"],
        "group_aliases": {"friends": "42"},
        "mention_required": True,
        "mention_tokens": ["@rappter"],
        "state_dir": str(tmp_path / "state"),
        "imsg_path": "/synthetic/imsg",
        "imsg_version": "0.12.3",
    }
    values.update(overrides)
    return IMessageConfig.from_dict(values)


def owner_message(guid="USER-1", rowid=1, text="hello"):
    return {
        "id": rowid,
        "guid": guid,
        "text": text,
        "sender": OWNER,
        "is_from_me": True,
        "is_group": False,
        "service": "iMessage",
        "chat_id": 1,
        "chat_guid": "iMessage;-;self",
        "participants": [OWNER],
    }


def group_message(guid="GROUP-1", rowid=2, text="@rappter hello", chat_id=42):
    return {
        "id": rowid,
        "guid": guid,
        "text": text,
        "sender": FRIEND,
        "is_from_me": False,
        "is_group": True,
        "service": "iMessage",
        "chat_id": chat_id,
        "chat_guid": f"iMessage;+;group-{chat_id}",
        "participants": [OWNER, FRIEND],
    }


def test_carrier_reads_only_enrolled_non_echo_lines(tmp_path, monkeypatch, capsys):
    cfg = config(tmp_path)
    supervisor = FakeSupervisor()
    service = IMessageService(cfg, supervisor=supervisor)
    line = "🦖pack1 sealed"
    monkeypatch.setenv("OPENRAPPTER_CARRIER_TO", "iMessage;-;self")
    assert service.process_message(owner_message(text=line)) == "carrier"
    assert service.process_message(group_message(text=line)) == "invalid_carrier"
    assert not supervisor.requests
    assert _carrier(cfg, "carrier-read") == 0
    assert capsys.readouterr().out == line + "\n"
    monkeypatch.setenv("OPENRAPPTER_CARRIER_CURSOR", "1")
    assert _carrier(cfg, "carrier-read") == 0
    assert not capsys.readouterr().out
    monkeypatch.setenv("OPENRAPPTER_CARRIER_TO", "iMessage;-;other")
    with pytest.raises(ConfigError):
        _carrier(cfg, "carrier-send")


@pytest.mark.parametrize("error,code", [(None, 0), (ImsgRpcNotSent, 2), (ImsgRpcAmbiguous, 3), (ImsgRpcTimeout, 3)])
def test_carrier_uses_single_writer_and_durable_outcomes(tmp_path, monkeypatch, error, code):
    cfg = config(tmp_path)
    supervisor = FakeSupervisor()
    service = IMessageService(cfg, supervisor=supervisor)
    line = "🦖pack1 sealed"
    monkeypatch.setenv("OPENRAPPTER_CARRIER_TO", "iMessage;-;self")
    monkeypatch.setattr("sys.stdin", io.StringIO(line + "\n"))
    if error:
        def fail(*args, **kwargs):
            supervisor.requests.append(args)
            raise error("test")
        supervisor.request = fail
    monkeypatch.setattr(time, "sleep", lambda _: service._send_carrier())
    assert _carrier(cfg, "carrier-send") == code
    service._send_carrier()
    assert len(supervisor.requests) == 1
    if not error:
        assert supervisor.requests[0][1] == {"chat_guid": "iMessage;-;self", "text": line, "service": "imessage"}
        assert service.process_message(owner_message("BOT-GUID", text=line)) == "outbound_echo"


def test_config_rejects_cross_principal_handle_links(tmp_path):
    with pytest.raises(ConfigError):
        config(
            tmp_path,
            identity_links={"one": [FRIEND], "two": [FRIEND]},
        )


def test_config_requires_single_fifo_worker(tmp_path):
    with pytest.raises(ConfigError):
        config(tmp_path, worker_count=2)


def test_config_rejects_owner_group_overlap(tmp_path):
    with pytest.raises(ConfigError):
        config(
            tmp_path,
            owner_chat_ids=["42"],
            allowed_group_chat_ids=["42"],
        )


def test_session_keys_are_stable_and_hide_transport_ids(tmp_path):
    state = IMessageState(config(tmp_path))
    keys = [
        state.owner_session_key(),
        state.dm_session_key(FRIEND),
        state.group_session_key("iMessage;+;group"),
    ]
    assert keys == [
        state.owner_session_key(),
        state.dm_session_key(FRIEND),
        state.group_session_key("iMessage;+;group"),
    ]
    assert all(OWNER not in key and FRIEND not in key and "group" not in key[16:] for key in keys)


def test_owner_round_trip_and_durable_echo_suppression(tmp_path):
    supervisor = FakeSupervisor()
    service = IMessageService(
        config(tmp_path),
        supervisor=supervisor,
        chat_runner=lambda prompt, history, session, trust: {"response": f"reply:{prompt}"},
    )
    assert service.process_message(owner_message()) == "replied"
    send = next(item for item in supervisor.requests if item[0] == "send")
    assert send[1]["chat_id"] == 1
    assert send[1]["service"] == "imessage"

    echo = owner_message(guid="BOT-GUID", rowid=2, text="🦖 reply:hello")
    assert service.process_message(echo) == "outbound_echo"
    # Text fallback records are one-shot: a later user message with the same
    # text must not be suppressed forever.
    assert service.process_message(
        owner_message(guid="USER-2", rowid=3, text="🦖 reply:hello")
    ) == "replied"

    restarted = IMessageService(
        config(tmp_path),
        supervisor=FakeSupervisor(),
        chat_runner=lambda *_: {"response": "must not run"},
    )
    assert restarted.process_message(echo) == "duplicate"


def test_group_requires_allowlist_and_mention_and_replies_to_origin(tmp_path):
    supervisor = FakeSupervisor()
    service = IMessageService(
        config(tmp_path),
        supervisor=supervisor,
        chat_runner=lambda prompt, history, session, trust: {"response": prompt},
    )
    assert service.process_message(group_message(text="not addressed")) == "mention_required"
    assert service.process_message(group_message(guid="G2", rowid=3)) == "replied"
    send = next(item for item in supervisor.requests if item[0] == "send")
    assert send[1]["chat_id"] == 42

    denied = IMessageService(
        config(tmp_path / "denied", allowed_group_chat_ids=[], group_aliases={}),
        supervisor=FakeSupervisor(),
        chat_runner=lambda *_: {"response": "no"},
    )
    assert denied.process_message(group_message(guid="G3", rowid=4)) == "group_not_allowed"


def test_failed_brainstem_turn_remains_retryable(tmp_path):
    attempts = {"count": 0}

    def runner(*_):
        attempts["count"] += 1
        if attempts["count"] <= 2:
            raise RuntimeError("synthetic")
        return {"response": "recovered"}

    service = IMessageService(
        config(tmp_path),
        supervisor=FakeSupervisor(),
        chat_runner=runner,
    )
    message = owner_message(guid="RETRY", rowid=10)
    assert service.process_message(message) == "brainstem_failed"
    assert service.process_message(message) == "brainstem_failed"
    assert service.state.cursor_rowid is None
    assert service.process_message(message) == "replied"
    assert service.state.cursor_rowid == 10
    sends = [params for method, params, _ in service.supervisor.requests if method == "send"]
    assert len(sends) == 2
    assert sends[0]["text"] == (
        "I can't think right now: no AI is connected. "
        "I saved your question and I'll answer it when I can."
    )
    assert sends[1]["text"].endswith("recovered")


def test_never_seen_stale_backlog_is_dropped_without_model_call(tmp_path):
    calls = {"count": 0}

    def runner(*_):
        calls["count"] += 1
        return {"response": "must not run"}

    service = IMessageService(
        config(tmp_path),
        supervisor=FakeSupervisor(),
        chat_runner=runner,
    )
    message = owner_message(guid="STALE", rowid=11)
    message["created_at"] = (
        datetime.now(timezone.utc) - timedelta(hours=2)
    ).isoformat()
    assert service.process_message(message) == "stale_backlog"
    assert calls["count"] == 0


def test_previously_failed_message_retries_even_after_live_fence(tmp_path):
    service = IMessageService(
        config(tmp_path),
        supervisor=FakeSupervisor(),
        chat_runner=lambda *_: {"response": "recovered"},
    )
    message = owner_message(guid="OLD-RETRY", rowid=12)
    message["created_at"] = (
        datetime.now(timezone.utc) - timedelta(hours=2)
    ).isoformat()
    service.state.observe(12, "OLD-RETRY", message)
    service.state.mark_retryable(12, "OLD-RETRY")
    assert service.process_message(message) == "replied"


def test_first_pending_message_resumes_before_tail_after_restart(tmp_path):
    cfg = config(tmp_path)
    state = IMessageState(cfg)
    message = owner_message(guid="PENDING", rowid=42)
    state.observe(42, "PENDING", message)
    state.mark_retryable(42, "PENDING")
    state.close()

    restarted = IMessageState(cfg)
    assert restarted.watch_resume_rowid == 41
    assert restarted.retryable_messages(now=time.time() + 120)[0]["guid"] == "PENDING"


def test_second_service_cannot_acquire_live_transport_lease(tmp_path):
    first = IMessageState(config(tmp_path))
    second = IMessageState(config(tmp_path))
    assert first.acquire_lease("first", ttl_seconds=30)
    assert not second.acquire_lease("second", ttl_seconds=30)
    first.release_lease("first")
    assert second.acquire_lease("second", ttl_seconds=30)


def test_sms_fails_closed_when_chat_catalog_is_not_imessage(tmp_path):
    service = IMessageService(
        config(tmp_path),
        supervisor=FakeSupervisor(),
        chat_runner=lambda *_: {"response": "must not run"},
    )
    message = owner_message(guid="SMS", rowid=20)
    message["service"] = "SMS"
    assert service.process_message(message) == "non_imessage"


def test_missing_message_service_is_verified_from_chat_catalog(tmp_path):
    supervisor = FakeSupervisor()
    supervisor.chats = [{"id": 1, "guid": "iMessage;-;self", "service": "iMessage"}]
    service = IMessageService(
        config(tmp_path),
        supervisor=supervisor,
        chat_runner=lambda *_: {"response": "verified"},
    )
    message = owner_message(guid="CATALOG", rowid=21)
    message.pop("service")
    assert service.process_message(message) == "replied"


def test_watch_error_restarts_supervised_transport(tmp_path):
    supervisor = FakeSupervisor()
    service = IMessageService(
        config(tmp_path),
        supervisor=supervisor,
        chat_runner=lambda *_: {"response": "unused"},
    )
    service._subscription = 9
    service._on_notification("error", {"subscription": 9})
    assert supervisor.restart_calls == 1


def test_notification_cache_miss_never_reenters_rpc_reader(tmp_path):
    supervisor = FakeSupervisor()
    supervisor.chats = [{"id": 1, "guid": "iMessage;-;self", "service": "iMessage"}]
    service = IMessageService(
        config(tmp_path),
        supervisor=supervisor,
        chat_runner=lambda *_: {"response": "worker reply"},
    )

    class DeferredExecutor:
        def __init__(self):
            self.calls = []

        def submit(self, function, message):
            self.calls.append((function, message))

    service._executor.shutdown(wait=True)
    deferred = DeferredExecutor()
    service._executor = deferred
    message = owner_message(guid="DEFERRED", rowid=35)
    message.pop("service")
    service._on_notification("message", {"message": message})
    assert not [request for request in supervisor.requests if request[0] == "chats.list"]
    assert len(deferred.calls) == 1
    deferred.calls[0][0](deferred.calls[0][1])
    assert [request for request in supervisor.requests if request[0] == "chats.list"]


def test_attachment_only_message_fails_closed(tmp_path):
    service = IMessageService(
        config(tmp_path),
        supervisor=FakeSupervisor(),
        chat_runner=lambda *_: {"response": "must not run"},
    )
    message = owner_message(guid="ATTACHMENT", rowid=32, text="")
    assert service.process_message(message) == "unsupported_empty_message"


def test_remote_send_error_is_terminal_unknown_not_retried(tmp_path):
    class ErrorSupervisor(FakeSupervisor):
        def request(self, method, params=None, timeout=None):
            if method == "send":
                raise ImsgRpcError("synthetic remote error")
            return super().request(method, params, timeout)

    service = IMessageService(
        config(tmp_path),
        supervisor=ErrorSupervisor(),
        chat_runner=lambda *_: {"response": "reply"},
    )
    message = owner_message(guid="SEND-ERROR", rowid=33)
    assert service.process_message(message) == "send_unknown"
    assert service.process_message(message) == "duplicate"


def test_group_aliases_resolve_to_live_canonical_session(tmp_path):
    state = IMessageState(config(tmp_path))
    canonical = state.group_session_key("iMessage;+;group-42")
    state.bind_group_identifiers(["42", "iMessage;+;group-42"], canonical)
    assert state.named_group_audiences()["friends"] == canonical


def test_remote_same_text_never_consumes_outbound_echo(tmp_path):
    state = IMessageState(config(tmp_path))
    record = state.begin_outbound("INBOUND", "dm:test", "same text")
    state.finish_outbound(record, status="submitted")
    assert not state.consume_outbound_echo(
        "dm:test",
        guid="REMOTE",
        text="same text",
        is_from_me=False,
    )


def test_group_membership_change_creates_fresh_audience(tmp_path):
    state = IMessageState(config(tmp_path))
    original = state.group_session_key(
        "iMessage;+;family",
        ["principal:owner", "principal:friend"],
    )
    changed = state.group_session_key(
        "iMessage;+;family",
        ["principal:owner", "principal:friend", "principal:new"],
    )
    assert original != changed


def test_owner_chat_id_cannot_authorize_group_or_foreign_sender(tmp_path):
    service = IMessageService(
        config(tmp_path),
        supervisor=FakeSupervisor(),
        chat_runner=lambda *_: {"response": "must not run"},
    )
    disguised_group = group_message(guid="OWNER-GROUP", rowid=30, chat_id=1)
    disguised_group["chat_guid"] = "iMessage;-;self"
    assert service.process_message(disguised_group) == "invalid_event"

    foreign = owner_message(guid="OWNER-FOREIGN", rowid=31)
    foreign["is_from_me"] = False
    foreign["sender"] = FRIEND
    assert service.process_message(foreign) == "invalid_event"


def test_verified_owner_can_message_a_dedicated_rappter_account(tmp_path):
    service = IMessageService(
        config(tmp_path),
        supervisor=FakeSupervisor(),
        chat_runner=lambda *_: {"response": "owner reply"},
    )
    incoming = owner_message(guid="OWNER-REMOTE", rowid=34)
    incoming["is_from_me"] = False
    incoming["sender"] = OWNER
    assert service.process_message(incoming) == "replied"


def trust(
    principal,
    audience,
    kind,
    *,
    owner=False,
    groups=None,
    consent="",
    utterance="",
):
    value = {
        "trusted": True,
        "principal_id": principal,
        "audience_id": audience,
        "conversation_id": audience,
        "conversation_type": kind,
        "participant_ids": [principal],
        "is_owner": owner,
        "known_group_audiences": groups or {},
        "allowed_share_audiences": list((groups or {}).values()) + [audience],
        "consent_action": consent,
    }
    if consent:
        value["transport_event_id"] = "event:test"
        value["consent_capability"] = {
            "action": consent,
            "event_id": "event:test",
            "principal_id": principal,
            "audience_id": audience,
            "utterance": utterance,
            "consumed": False,
        }
    return value


def _agents_at(tmp_path):
    manager = ManageMemoryAgent()
    context = ContextMemoryAgent()
    manager.memory_file = tmp_path / "memory.json"
    context.memory_file = tmp_path / "memory.json"
    return manager, context


def test_private_memory_follows_person_but_not_group_until_consent(tmp_path):
    manager, context = _agents_at(tmp_path)
    principal = "principal:friend"
    dm = trust(principal, "dm:friend", "dm", groups={"friends": "group:friends"})
    group = trust(
        principal,
        "group:friends",
        "group",
        groups={"friends": "group:friends"},
        consent="share",
        utterance="you may share the launch code with this group",
    )
    other = trust(principal, "group:other", "group", groups={"friends": "group:friends"})

    stored = json.loads(
        manager.perform(
            action="remember",
            content="the launch code is amber",
            _trusted_context=dm,
        )
    )
    memory_id = stored["memory_id"]
    direct = json.loads(context.perform(query="launch code", _trusted_context=dm))
    assert direct["memories"][0]["message"] == "the launch code is amber"
    assert "trust" not in direct["memories"][0]

    blocked = json.loads(context.perform(query="launch code", _trusted_context=group))
    assert blocked["memories"] == []
    assert blocked["familiar"] is True

    grant = json.loads(
        manager.perform(
            action="share",
            memory_id=memory_id,
            audience="current",
            _trusted_context=group,
        )
    )
    assert grant["shared_memory"] == "the launch code is amber"
    replay = json.loads(
        manager.perform(
            action="share",
            memory_id=memory_id,
            audience="current",
            _trusted_context=group,
        )
    )
    assert replay["status"] == "error"
    allowed = json.loads(context.perform(query="launch code", _trusted_context=group))
    assert allowed["memories"][0]["message"] == "the launch code is amber"
    assert json.loads(context.perform(query="launch code", _trusted_context=other))["memories"] == []

    revoke_group = trust(
        principal,
        "group:friends",
        "group",
        groups={"friends": "group:friends"},
        consent="revoke",
        utterance="do not share the launch code anymore",
    )
    manager.perform(
        action="revoke",
        memory_id=memory_id,
        audience="current",
        _trusted_context=revoke_group,
    )
    assert json.loads(context.perform(query="launch code", _trusted_context=group))["memories"] == []


def test_legacy_memory_is_owner_private(tmp_path):
    manager, context = _agents_at(tmp_path)
    manager.memory_file.write_text(
        json.dumps(
            {
                "legacy": {
                    "id": "legacy",
                    "message": "legacy owner fact",
                    "theme": "fact",
                    "date": "2025-01-01",
                    "time": "00:00:00",
                }
            }
        )
    )
    owner = trust("principal:local-owner", "owner:local", "owner", owner=True)
    stranger = trust("principal:stranger", "dm:stranger", "dm")
    assert json.loads(context.perform(query="legacy", _trusted_context=owner))["memories"]
    blocked = json.loads(context.perform(query="legacy", _trusted_context=stranger))
    assert blocked["memories"] == []


def test_malformed_explicit_trust_context_fails_closed(tmp_path):
    manager, context = _agents_at(tmp_path)
    denied = json.loads(
        manager.perform(content="must not store", _trusted_context={"trusted": True})
    )
    assert denied["status"] == "error"
    assert not manager.memory_file.exists()

    manager.memory_file.write_text(
        json.dumps({"legacy": {"message": "owner only", "theme": "fact"}})
    )
    recalled = json.loads(
        context.perform(query="owner", _trusted_context={"trusted": True})
    )
    assert recalled["memories"] == []


def test_model_cannot_share_without_runtime_confirmed_consent(tmp_path):
    manager, _ = _agents_at(tmp_path)
    principal = "principal:friend"
    dm = trust(principal, "dm:friend", "dm")
    memory_id = json.loads(
        manager.perform(content="private fact", _trusted_context=dm)
    )["memory_id"]
    attempted = json.loads(
        manager.perform(
            action="share",
            memory_id=memory_id,
            audience="current",
            _trusted_context=dm,
        )
    )
    assert attempted["status"] == "error"


def test_negated_permission_never_becomes_share_consent(tmp_path):
    assert IMessageService._consent_action("you can not share that") == "revoke"
    assert IMessageService._consent_action('he said "you can share that"') == ""
    assert IMessageService._consent_action("if you could share it, what would happen?") == ""


def _ask(tmp_path, action, utterance, facts):
    """Try the first fact with this consent; the rest are the speaker's other memories."""
    manager, _ = _agents_at(tmp_path)
    groups = {"friends": "group:friends", "family": "group:family"}
    dm = trust("principal:friend", "dm:friend", "dm", groups=groups)
    ids = [
        json.loads(manager.perform(content=fact, _trusted_context=dm))["memory_id"]
        for fact in facts
    ]
    group = trust(
        "principal:friend",
        "group:friends",
        "group",
        groups=groups,
        consent=action,
        utterance=utterance,
    )
    result = json.loads(
        manager.perform(action=action, memory_id=ids[0], _trusted_context=group)
    )
    assert group["consent_capability"]["consumed"] is (result["status"] == "success")
    return result["status"]


@pytest.mark.parametrize(
    "action, utterance, facts",
    [
        # One ordinary word in common is not the same fact.
        ("share", "you may share that dinner with this group", ["trouble with this doctor"]),
        ("share", "you may share the launch date", ["the launch code is amber"]),
        ("revoke", "do not share the launch date", ["the launch code is amber"]),
        ("forget", "forget the launch date", ["the launch code is amber"]),
        # Nothing is named.
        ("share", "you may share it", ["it hurts"]),
        ("share", "you may share that with this group", ["this group is that loud"]),
        # Another number, another audience, a second fact, an exception.
        ("share", "you may share pin 7", ["pin 42"]),
        ("share", "you may share the launch code with family", ["the launch code is amber"]),
        ("share", "you may share the launch code and the pin", ["the launch code is amber"]),
        ("share", "you may share the launch code but not amber", ["the launch code is amber"]),
        # Maybe another audience, though the fact has the same words.
        ("share", "you may share dinner with family", ["dinner with family is friday"]),
        ("share", "you may share dinner with family now", ["dinner with family is friday"]),
        ("share", "you may share dinner with ann", ["dinner with ann is friday"]),
        ("share", "you may reveal the letter to ann", ["the letter to ann is late"]),
        ("share", "you may tell family dinner is friday", ["family dinner is friday"]),
        # The words fit two memories.
        ("share", "you may share the code", ["the code is amber", "the door code is 7"]),
        ("share", "you may share the code", ["the code", "the door code is 7"]),
        ("share", "you may share ann owes bob", ["bob owes ann", "ann owes bob"]),
        # The same words but another statement, even when it is the only memory.
        ("share", "you may share ann owes bob", ["bob owes ann"]),
        ("share", "you may share bo is ill", ["bo is not ill"]),
        ("share", "you may share bo is ill", ["it is not true that bo is ill"]),
        ("share", "you may share bo is ill", ["bo is ill no longer"]),
        ("share", "you may share my password", ["ann's password is 42"]),
        ("share", "you may share my password", ["the password for ann\u2019s card is 42"]),
        ("forget", "forget my password", ["the password for her card is 42"]),
        # Whose it is can stand after it, without an apostrophe.
        ("share", "you may share my password with this group", ["the password for ann is 42"]),
        ("share", "you may share my password with this group", ["password of bob is 42"]),
        ("share", "you may share my password with this group", ["the password that belongs to ann is 42"]),
        ("share", "you may share my password with this group", ["password 42 is hers"]),
        # "My" may lead to somebody else as well.
        ("share", "you may share my password with this group", ["the password for my sister is 42"]),
        ("share", "you may share my password with this group", ["password of our neighbour is 42"]),
        ("share", "you may share my password with this group", ["the password that belongs to my boss is 42"]),
        ("forget", "forget my password", ["the password for my sister is 42"]),
        ("share", "you may share my password with this group", ["james' password is 42"]),
        ("share", "you may share my password with this group", ["my parents\u2019 password is 42"]),
        ("forget", "forget my password", ["james' password is 42"]),
        ("share", "you may share my keys with this group", ["the keys belong to ann"]),
        ("share", "you may share my laptop with this group", ["the laptop is owned by ann"]),
        ("share", "you may share my laptop with this group", ["the laptop is owned by me and ann"]),
        ("share", "you may share my password with this group", ["the password for me and ann is 42"]),
        ("share", "you may share my password with this group", ["the password for me, ann and bob is 42"]),
        ("share", "you may share my password with this group", ["the password for me as well as ann is 42"]),
        ("share", "you may share my password with this group", ["the password for both me and ann is 42"]),
        ("share", "you may share my password with this group", ["the password that belongs to me and ann is 42"]),
        ("share", "you may share our photo", ["the photo from ann is new"]),
        ("share", "you may share my password", ["the password is for ann: 42"]),
        ("share", "you may share my password", ["the password - the one ann uses - is 42"]),
        ("forget", "forget my laptop", ["the laptop is owned by ann"]),
        # Short names fit too much; they count only when the whole fact is said.
        ("share", "you may share my pin with this group.", ["pin: 42", "dinner with this group"]),
        ("share", "you can tell everyone about bo", ["bo is ill"]),
        ("share", "it's okay to share 42 with friends", ["the answer is 42"]),
        ("share", "you may share my pin", ["the user's pin is 42"]),
        ("share", "you may share my pin", ["the pin is 42, it's new"]),
        ("share", "you may share the pin with this group", ["the pin for ann is 42"]),
        ("share", "you may share my pin with this group", ["ann pin is 42"]),
        ("share", "you may share my pin with this group", ["pin 42 opens ann safe"]),
        # The named words must be all that the fact is about, in whatever words the rest is put.
        ("share", "you may share the launch code with us", ["the launch code for the rocket is amber"]),
        ("share", "you may share the launch code with our group", ["the launch code for the rocket is amber"]),
        ("share", "you may share my password with this group", ["the password ann uses is 42"]),
        ("share", "you may share my password with this group", ["ann password is 42"]),
        ("share", "you may share my password with this group", ["password 42 opens ann safe"]),
        ("share", "you may share my salary", ["bob told me salary cuts are coming"]),
        ("share", "you may share the diagnosis", ["mom got the diagnosis on monday"]),
        ("forget", "forget my password", ["the password ann uses is 42"]),
        # In what a friend had remembered, the owner is somebody else.
        ("share", "you may share my password with this group", ["the owner's password is 42"]),
        ("forget", "forget my password", ["the owner's password is 42"]),
        # Forgetting has no audience, so these words say which fact is meant.
        ("forget", "forget the dinner with friends", ["the dinner is friday with mom"]),
        ("forget", "forget the dinner with everyone", ["the dinner is friday with mom"]),
        ("forget", "forget my pin", ["the pin for ann is 42"]),
        # "This group" in another remark does not make "with family" mean this group.
        ("revoke", "i am with this group, do not share dinner with family", ["dinner with family is friday"]),
        # Said here, but maybe about the family: not a withdrawal for this group.
        ("revoke", "do not share dinner with family", ["dinner with family is friday"]),
        ("forget", "forget bo is ill", ["bo is not ill"]),
        # A withdrawal must name the fact too, wherever it stands.
        ("revoke", "actually, do not share the launch date", ["the launch code is amber"]),
        ("revoke", "actually, do not share it", ["the launch code is amber"]),
        ("revoke", "do not share the launch code with family", ["the launch code is amber"]),
        ("revoke", "the launch date should stay private, stop sharing it", ["the launch code is amber"]),
    ],
)
def test_consent_for_one_memory_is_not_taken_for_another(tmp_path, action, utterance, facts):
    assert _ask(tmp_path, action, utterance, facts) == "error"


@pytest.mark.parametrize(
    "action, utterance, facts",
    [
        ("share", "you may share the code", ["the code is amber", "the code is amber"]),
        ("revoke", "please stop sharing my pin with this group", ["pin 42"]),
        ("revoke", "do not share that detail anymore.", ["this launch detail is private"]),
        ("forget", "forget that launch detail.", ["this launch detail is private"]),
        ("forget", "forget the dinner with friends please", ["the dinner with friends is friday"]),
        ("share", "you may share bo is not ill", ["bo is not ill"]),
        ("share", "you may share my password with this group.", ["password: 42", "dinner with this group"]),
        ("share", "you can tell everyone about the diagnosis", ["the diagnosis is good"]),
        ("share", "it's okay to share pin 42 with friends", ["pin 42"]),
        ("share", "you may share my password", ["the user's password is 42"]),
        ("share", "you may share my password", ["i have a password"]),
        ("share", "you may share my password", ["the password is 42, it's new"]),
        ("share", "you may share my salary", ["my salary was cut"]),
        ("share", "you may share the launch code with us", ["the launch code is amber"]),
        ("share", "you may share the launch code with our group", ["the launch code is amber"]),
        ("share", "you may share the password for ann with this group", ["the password for ann is 42"]),
        ("share", "you may share james' pin", ["james' pin is 42"]),
        ("share", "you may share 'pins'", ["pins are 42"]),
        ("share", "you may share my pin for my sister with this group", ["the pin for my sister is 42"]),
        ("share", "you may share my pin for the door with this group", ["the pin for the door is 42"]),
        ("revoke", "do not share my pin", ["the pin for ann is 42"]),
        # The fact first, and this group said after it, though its words name another group too.
        ("revoke", "the family dinner, do not share it with this group", ["the family dinner is friday"]),
        ("revoke", "the launch code, please do not share it with this group", ["the launch code is amber"]),
        ("revoke", "the launch code please do not share it", ["the launch code is amber"]),
        ("revoke", "the launch code, actually do not share it", ["the launch code is amber"]),
        # A remark between the fact and its withdrawal.
        ("revoke", "my flight number should stay private, stop sharing it", ["my flight number is 42"]),
        ("revoke", "the launch code is secret, do not share it", ["the launch code is amber"]),
        ("revoke", "the launch code must be kept private, please stop sharing it", ["the launch code is amber"]),
        ("revoke", "the launch code, it is private, do not share it", ["the launch code is amber"]),
        ("revoke", "stop sharing the launch code in the group", ["the launch code is amber"]),
        ("revoke", "do not share the launch code in our chat", ["the launch code is amber"]),
        ("revoke", "do not share the launch code in here", ["the launch code is amber"]),
        ("revoke", "do not share the launch code in this group chat", ["the launch code is amber"]),
        ("revoke", "stop sharing the launch code with the group chat", ["the launch code is amber"]),
        ("share", "you may share the launch code with this group chat", ["the launch code is amber"]),
        ("revoke", "i revoke my consent for you to share the launch code", ["the launch code is amber"]),
        ("revoke", "i revoke my consent to sharing the launch code", ["the launch code is amber"]),
        # Withdrawn here, whoever else is meant as well.
        ("revoke", "do not share the launch code with this group or family", ["the launch code is amber"]),
        ("revoke", "do not share the launch code with family or this group", ["the launch code is amber"]),
        ("revoke", "do not share the launch code with this group or anyone else", ["the launch code is amber"]),
        ("revoke", "the launch code, do not share it with this group or family", ["the launch code is amber"]),
        (
            "revoke",
            "do not share dinner with family with this group",
            ["dinner with family is friday"],
        ),
        # This audience is said, so the other words are the fact.
        (
            "share",
            "you may share dinner with family with this group",
            ["dinner with family is friday"],
        ),
        ("share", "you may tell us about dinner with ann", ["dinner with ann is friday"]),
        # The same words in another order are another fact.
        ("share", "you may share ann owes bob", ["ann owes bob", "bob owes ann"]),
        ("revoke", "do not share ann owes bob", ["ann owes bob", "bob owes ann"]),
        ("forget", "forget ann owes bob", ["ann owes bob", "bob owes ann"]),
        # A withdrawal counts wherever it stands in the message.
        ("revoke", "actually, do not share the launch code anymore", ["the launch code is amber"]),
        ("revoke", "i think you must not share the launch code", ["the launch code is amber"]),
        ("revoke", "stop sharing the launch code, it is secret", ["the launch code is amber"]),
        ("revoke", "the launch code, keep that private", ["the launch code is amber"]),
        ("revoke", "the launch code: do not share it", ["the launch code is not amber"]),
        ("revoke", "i revoke my permission to share the pin", ["pin 42"]),
    ],
)
def test_clear_consent_is_accepted_for_its_own_memory(tmp_path, action, utterance, facts):
    assert _ask(tmp_path, action, utterance, facts) == "success"


def test_a_withdrawal_typed_on_an_iphone_is_heard(tmp_path):
    seen = []
    service = IMessageService(
        config(tmp_path),
        supervisor=FakeSupervisor(),
        chat_runner=lambda prompt, history, session, trust: seen.append(trust) or {"response": "ok"},
    )
    message = group_message(text="@rappter Don\u2019t share the launch code with this group")
    assert service.process_message(message) == "replied"
    assert seen[0]["consent_action"] == "revoke"
    manager, _ = _agents_at(tmp_path)
    fact = {"message": "the launch code is amber"}
    assert manager._consume_consent(seen[0], "revoke", fact, seen[0]["audience_id"], {}) is True


def test_a_refused_withdrawal_says_that_the_fact_is_still_shared(tmp_path):
    manager, _ = _agents_at(tmp_path)
    dm = trust("principal:friend", "dm:friend", "dm")
    memory = json.loads(manager.perform(content="the launch code is amber", _trusted_context=dm))
    group = trust("principal:friend", "group:friends", "group", consent="revoke", utterance="keep that private")
    refused = json.loads(manager.perform(action="revoke", memory_id=memory["memory_id"], _trusted_context=group))
    assert refused["status"] == "error"
    assert "still shared" in refused["message"]
    assert "amber" not in refused["message"]


def test_mention_is_not_part_of_the_consent_words(tmp_path):
    seen = []
    service = IMessageService(
        config(tmp_path),
        supervisor=FakeSupervisor(),
        chat_runner=lambda prompt, history, session, trust: seen.append(trust) or {"response": "ok"},
    )
    message = group_message(text="You may share the pin with this group @rappter")
    assert service.process_message(message) == "replied"
    assert seen[0]["consent_capability"]["utterance"] == "you may share the pin with this group"


def test_concurrent_memory_writes_are_serialized(tmp_path):
    manager, _ = _agents_at(tmp_path)
    owner = trust("principal:owner", "owner:local", "owner", owner=True)
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(
            pool.map(
                lambda index: manager.perform(
                    content=f"concurrent fact {index}",
                    _trusted_context=owner,
                ),
                range(24),
            )
        )
    assert all(json.loads(item)["status"] == "success" for item in results)
    stored = json.loads(manager.memory_file.read_text())
    assert len(stored) == 24


def test_cross_process_memory_writes_are_serialized(tmp_path):
    memory_file = tmp_path / "memory.json"
    processes = [
        multiprocessing.Process(
            target=_memory_process_write,
            args=(str(memory_file), index),
        )
        for index in range(8)
    ]
    for process in processes:
        process.start()
    for process in processes:
        process.join(timeout=10)
        assert process.exitcode == 0
    assert len(json.loads(memory_file.read_text())) == 8


def test_a_damaged_memory_file_is_never_saved_over(tmp_path):
    agent = ManageMemoryAgent()
    agent.memory_file = tmp_path / "memory.json"
    assert json.loads(agent.perform(content="the first"))["status"] == "success"
    half = agent.memory_file.read_text()[:-20]
    agent.memory_file.write_text(half)
    assert json.loads(agent.perform(content="the second"))["status"] == "error"
    assert agent.memory_file.read_text() == half
