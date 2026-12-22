import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import socket
import ssl
import sys
import threading
import time

import pytest


AGENT = Path(__file__).resolve().parents[2] / "organs/hatch/hatch_agent.py"


@pytest.mark.skipif(os.name == "nt", reason="Uses a POSIX openssl stub")
def test_hatch_invitation_contains_only_public_data(tmp_path):
    openssl = tmp_path / "openssl"
    openssl.write_text("#!/bin/sh\necho private > device.key\necho public > device.pem\n")
    openssl.chmod(0o700)
    env = {"HOME": str(tmp_path), "OPENRAPPTER_HOME": str(tmp_path), "PATH": str(tmp_path)}

    def hatch(*args):
        return subprocess.run([sys.executable, AGENT, *args], env=env, cwd=tmp_path,
                              check=True, capture_output=True, text=True).stdout

    hatch("init", "--", "desk.local")
    invitation = tmp_path / "desk.json"
    output = hatch("invite", "--", invitation)
    data = json.loads(invitation.read_text())
    assert data["host"] == "desk.local"
    assert data["cert"] == "public\n"
    assert "private" not in invitation.read_text() + output
    assert hashlib.sha256(invitation.read_bytes()).hexdigest()[:24] in output


@pytest.fixture
def devices(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    for name in ("OPENRAPPTER_NEEDS_DIR", "OPENRAPPTER_NEEDS_NOTIFY"):
        monkeypatch.delenv(name, raising=False)

    def device(name):
        monkeypatch.setenv("OPENRAPPTER_HOME", str(tmp_path / name))
        spec = importlib.util.spec_from_file_location(name, AGENT)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module._cli = lambda: None
        module._identity(name + ".local")
        return module

    a, b = device("a"), device("b")
    a._pair(*b._invite())
    b._pair(*a._invite())
    return a, b


@pytest.fixture
def outbound(devices, monkeypatch):
    if not ssl.HAS_TLSv1_3:
        pytest.skip("Hatch requires TLS 1.3")
    a, b = devices
    monkeypatch.setattr(socket, "gethostbyname", lambda host: "127.0.0.1")
    with a._PresenceServer(("127.0.0.1", 0), a._Handler) as server:
        server.context = a._context(server=True)
        server.sync_enabled = True
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield a, b, ("a.local", server.server_port, b._context())
        finally:
            server.shutdown()
            worker.join()


def test_collection_retries_and_revocation(outbound, monkeypatch):
    a, b, target = outbound
    channel = a._channel("b.local")
    for i in range(9):
        a._chat("send", "b.local", str(i) * 4096)
    with socket.socket() as refused, pytest.raises((ConnectionRefusedError, TimeoutError)):
        refused.bind(("127.0.0.1", 0))
        a._flush("b.local", refused.getsockname()[1], a._context())
    assert b._collect(*target)
    first = a._pending(channel)
    assert len(first) == 8
    with monkeypatch.context() as patch:
        # Drop the receipts in transit. A sends the identical batch again.
        patch.setattr(b, "_post", lambda *args: {"messages": first})
        b._collect(*target)
    turns = b._chat("history", "a.local")["turns"]
    assert len(turns) == 8 and all(t["via"] == "collected" for t in turns)
    with pytest.raises(ValueError, match="Message id conflict"):
        b._store(b._channel("a.local"), dict(first[0], content="changed"), "user")
    b._collect(*target)
    assert len(a._pending(channel)) == 1
    b._collect(*target)
    assert not a._pending(channel)
    assert len(b._chat("history", "a.local")["turns"]) == 9
    a._chat("send", "b.local", "private")
    a._atomic(a.ROOT / "paired.json", "{}")
    with pytest.raises(ValueError, match="403"):
        b._collect(*target)
    assert a._pending(channel)[0]["content"] == "private"


def invite(**changes):
    data = dict(name="RAPPTER-1", fingerprint="x" * 43, port=18791, addresses=["192.168.1.2"],
                expires=int(time.time()) + 600)
    return {"id": os.urandom(16).hex(), "type": "pack-invite", "content": {**data, **changes}}


def test_old_listener_still_receives_plain_push(outbound, monkeypatch):
    a, b, target = outbound
    monkeypatch.setattr(a, "PULL", "/unsupported")
    b._store(b._channel("a.local"), invite(), "assistant")
    b._chat("send", "a.local", "hello")
    assert not b._collect(*target)
    b._flush(*target, typed=False)
    turn, = a._chat("history", "b.local")["turns"]
    assert turn["via"] == "pushed" and turn["content"] == "hello"
    assert b._pending(b._channel("a.local"))[0]["type"] == "pack-invite"


@pytest.mark.parametrize("installed", [False, True])
def test_card_round_trip_before_join(outbound, monkeypatch, installed):
    a, b, target = outbound
    joined = threading.Event()
    monkeypatch.setattr(b, "_join", lambda cli, data: joined.set())
    if installed:
        monkeypatch.setattr(b, "_cli", lambda: ["openrappter"])
        original = b._raise_card
        monkeypatch.setattr(b, "_raise_card", lambda cli, *args: original(None, *args))
    a._store(a._channel("b.local"), invite(), "assistant")
    b._collect(*target)
    b._process("a.local")
    assert not joined.is_set()
    local, = (b.ROOT.parent / "needs").glob("*.json")
    assert ("--join 192.168.1.2:18791" in json.loads(local.read_text())["ctx"]) != installed
    b._flush(*target)
    a._process("b.local")
    mirror, = (a.ROOT.parent / "needs").glob("*.json")
    question = json.loads(mirror.read_text())
    assert "On b.local: RAPPTER-1 invites" in question["title"]
    assert not joined.is_set()
    mirror.with_suffix(".answer.json").write_text(json.dumps({"v": 1, "id": question["id"], "choice": 1}))
    a._process("b.local")
    assert not joined.is_set()
    b._collect(*target)
    b._process("a.local")
    assert json.loads(local.with_suffix(".answer.json").read_text())["choice"] == 1
    if installed:
        assert joined.wait(1)
        assert not (b.ROOT.parent / "visits.json").exists()
    else:
        assert "--join" in json.loads((b.ROOT.parent / "visits.json").read_text())[0]["what"]
        assert not joined.is_set()


def test_local_approval_required(devices, monkeypatch):
    _, b = devices
    joined = threading.Event()
    monkeypatch.setattr(b, "_cli", lambda: ["openrappter"])
    monkeypatch.setattr(b, "_join", lambda cli, data: joined.set())
    original = b._raise_card

    def raise_local(cli, *args):
        original(None, *args)
        return False

    monkeypatch.setattr(b, "_raise_card", raise_local)
    channel = b._channel("a.local")
    b._store(channel, invite(), "user")
    b._process("a.local")
    b._process("a.local")
    assert not b._pending(channel) and not joined.is_set()
    forged = {"id": "a" * 32, "type": "card", "content": {"ticket": "b" * 32, "choice": 1}}
    with pytest.raises(ValueError, match="No matching"):
        b._store(channel, forged, "user")
    card, = (b.ROOT.parent / "needs").glob("*.json")
    card.with_suffix(".answer.json").write_text(json.dumps({"v": 1, "id": card.stem, "choice": 1}))
    b._process("a.local")
    assert joined.wait(1)


@pytest.mark.parametrize("words, choice", [({"label": "Join"}, 1), ("Join", 1), ({"v": 1, "choice": 2}, 2)])
def test_a_note_does_not_block_the_relayed_answer(devices, words, choice):
    _, b = devices
    b._store(b._channel("a.local"), invite(), "user")
    b._process("a.local")
    card, = (b.ROOT.parent / "needs").glob("*.json")
    path = card.with_suffix(".answer.json")
    path.write_text(json.dumps({"id": card.stem, **words} if isinstance(words, dict) else words))
    assert b._choice(card.stem, "answer1") == choice
    assert len(list(path.parent.glob("*.note-*.txt"))) == (choice == 1)


def test_expired_card_cannot_queue_install(devices, monkeypatch):
    _, b = devices
    packet = invite()
    b._store(b._channel("a.local"), packet, "user")
    b._process("a.local")
    card, = (b.ROOT.parent / "needs").glob("*.json")
    card.with_suffix(".answer.json").write_text(json.dumps({"v": 1, "id": card.stem, "choice": 1}))
    monkeypatch.setattr(time, "time", lambda: packet["content"]["expires"])
    b._process("a.local")
    assert not b._pending(b._channel("a.local"))
    assert not (b.ROOT.parent / "visits.json").exists()


def test_invalid_expired_and_rate_limited(devices):
    _, b = devices
    channel = b._channel("a.local")
    for packet in (invite(expires=0), invite(port=True), invite(name="bad\n1. Join"),
                   invite(addresses=["example.com"]), invite(fingerprint="short")):
        with pytest.raises(ValueError):
            b._store(channel, packet, "user")
    assert not b._chat("history", "a.local")["turns"]
    for _ in range(3):
        b._store(channel, invite(), "user")
    with pytest.raises(ValueError, match="rate limit"):
        b._store(channel, invite(), "user")


def test_bad_invite_does_not_block_or_ack_other_mail(devices, monkeypatch):
    _, b = devices
    receipts = []

    def exchange(host, port, ctx, channel, request, route):
        receipts.append(request["ack"])
        return {"messages": [invite(expires=0), {"id": "a" * 32, "content": "hello"}]}

    monkeypatch.setattr(b, "_post", exchange)
    b._collect("a.local", 8443, None)
    b._collect("a.local", 8443, None)
    assert receipts == [[], ["a" * 32]]
    assert len(b._chat("history", "a.local")["turns"]) == 1
