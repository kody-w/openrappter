import hashlib
import json
import sys

import pytest

from openrappter import needs
from openrappter.agents import absorb_agent as absorb


CODE = b'''from agents.basic_agent import BasicAgent
class EchoAgent(BasicAgent):
    """Repeat the input."""
    def __init__(self):
        super().__init__("Echo", {"name": "Echo"})
    def perform(self, **kwargs):
        return kwargs["query"]
'''


@pytest.fixture
def run(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("OPENRAPPTER_HOME", str(tmp_path / "app"))
    monkeypatch.delenv("OPENRAPPTER_NEEDS_DIR", raising=False)
    monkeypatch.setattr(absorb, "_fetch", lambda *args: pytest.fail("Unexpected network"))

    def call(action, **kwargs):
        return json.loads(absorb.AbsorbAgent().perform(action=action, **kwargs))

    return call


def test_rar_to_discovery_and_undo(run, tmp_path, monkeypatch):
    from openrappter import cli

    base = "https://example.org/main"
    entry = {"name": "@demo/echo", "display_name": "Echo", "description": "Repeat input",
             "version": "1", "_file": "agents/@demo/echo_agent.py",
             "_sha256": hashlib.sha256(CODE).hexdigest()}
    registry = {"raw_base": base + "/", "agents": [entry, *[
        {**entry, "name": f"@demo/echo{i}"} for i in range(12)
    ]]}
    with monkeypatch.context() as patch:
        files = {absorb.REGISTRY: json.dumps(registry).encode(), base + "/" + entry["_file"]: CODE}
        patch.setattr(absorb, "_fetch", lambda url, limit: files[url])
        matches = run("search", query="REPEAT")["agents"]
        assert len(matches) == 10
        assert matches[0] == {k: entry[k] for k in ("name", "description", "display_name", "version")}
        assert not run("search", query="unrelated")["agents"]
        proposal = run("propose", source=entry["name"])

    card = needs.get(proposal["card_id"])
    assert card["title"] == "Learn Echo?" and entry["description"] in card["ctx"]
    assert [opt["label"] for opt in card["opts"]] == ["Learn it", "Not now"]
    assert needs.needs_dir() == tmp_path / "app/needs"
    monkeypatch.setattr(cli, "CLAWHUB_AVAILABLE", False)
    monkeypatch.setattr(cli, "PACKAGE_ROOT", tmp_path)
    monkeypatch.delitem(sys.modules, "agents.basic_agent", raising=False)
    monkeypatch.delitem(sys.modules, "agents.user_demo_echo_agent", raising=False)
    assert run("settle")["results"] == []
    assert cli.AgentRegistry().get_agent("Echo") is None
    needs.answer(card["id"], 1, "cli")
    assert run("settle")["results"][0]["outcome"] == "installed"
    assert run("settle")["results"] == []
    assert cli.AgentRegistry().get_agent("Echo").perform(query="hello") == "hello"
    receipt, = run("list")["agents"]
    assert receipt["source"] == entry["name"] and receipt["time"] > 0
    assert receipt["sha256"] == entry["_sha256"]
    assert run("undo", name=receipt["name"])["action"] == "undo"
    assert not run("list")["agents"]
    assert cli.AgentRegistry().get_agent("Echo") is None
    assert next((tmp_path / "app/absorb/undone").glob("*.py")).read_bytes() == CODE


def test_use_agent_version(run, tmp_path, monkeypatch):
    from openrappter import cli

    monkeypatch.setattr(cli, "CLAWHUB_AVAILABLE", False)
    monkeypatch.setattr(cli, "PACKAGE_ROOT", tmp_path)
    (tmp_path / "agents").mkdir()
    app = tmp_path / "app"
    name = "echo_agent.py"
    other = CODE.replace(b'return kwargs["query"]', b'return "selected"')
    sha = hashlib.sha256(other).hexdigest()
    version = app / "agents" / f"{name}@{sha[:12]}"
    version.mkdir(parents=True)
    (app / "agents" / name).write_bytes(CODE)
    (version / name).write_bytes(other)
    assert cli.AgentRegistry().get_agent("Echo").perform(query="original") == "original"
    (app / "config.json").write_text(json.dumps({"absorb": {"active": {f"agent:{name}": sha}}}))
    assert cli.AgentRegistry().get_agent("Echo").perform() == "selected"
    assert (app / "agents" / name).read_bytes() == CODE


def test_warn_without_executing_then_decline(run, tmp_path, monkeypatch):
    monkeypatch.setenv("OPENRAPPTER_NEEDS_DIR", str(tmp_path / "cards"))
    code = CODE + b'raise RuntimeError("executed")\nimport subprocess\nAPI_KEY = "fake-value"\n'
    monkeypatch.setattr(absorb, "_fetch", lambda url, limit: code)
    assert run("propose", source="http://example.org/a.py")["status"] == "error"
    assert run("propose", source="https://example.org/a.js")["status"] == "error"
    proposal = run("propose", source="https://example.org/a.py")
    ctx = needs.get(proposal["card_id"])["ctx"]
    assert "secret" in ctx and "subprocess" in ctx and "fake-value" not in ctx
    needs.answer(proposal["card_id"], 2, "gateway")
    assert run("settle")["results"][0]["outcome"] == "discarded"
    assert not list((tmp_path / "app/absorb/staging").iterdir())
    assert not (tmp_path / "app/agents").exists()


@pytest.mark.parametrize("code", [b"bad syntax!", b"class A(BasicAgent): pass",
                                  CODE + CODE, CODE + b"#" * 204800])
def test_invalid_file_never_opens_card(run, tmp_path, code):
    path = tmp_path / "echo.py"
    path.write_bytes(code)
    assert run("propose", source=str(path))["status"] == "error"
    assert not needs.list_open()


def test_approval_is_bound_to_one_copy_and_cannot_overwrite(run, tmp_path):
    path = tmp_path / "echo.py"
    path.write_bytes(CODE)
    first = run("propose", source=str(path))
    staged = next((tmp_path / "app/absorb/staging").glob("*.py"))
    staged.write_bytes(CODE + b"# modified")
    second = run("propose", source=str(path))
    needs.answer(first["card_id"], 1, "cli")
    assert "changed" in run("settle")["message"]
    target = tmp_path / "app/agents/echo_agent.py"
    assert not target.exists()
    target.parent.mkdir()
    target.write_bytes(b"original")
    needs.answer(second["card_id"], 1, "cli")
    assert "overwrite" in run("settle")["message"]
    assert target.read_bytes() == b"original"
    assert not run("list")["agents"]
