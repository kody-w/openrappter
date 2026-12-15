import json

from openrappter import brainstem


def _point_at(monkeypatch, tmp_path, content):
    path = tmp_path / ".copilot_token"
    path.write_text(content, encoding="utf-8")
    monkeypatch.setenv("OPENRAPPTER_BRAINSTEM_TOKEN_FILE", str(path))
    monkeypatch.setenv("OPENRAPPTER_BORROW_BRAINSTEM", "1")
    return path


def test_reads_json_plain_and_off(tmp_path, monkeypatch):
    path = _point_at(monkeypatch, tmp_path, json.dumps({"access_token": "ghu_b", "refresh_token": "r"}))
    assert brainstem.read_borrowed_brainstem_token() == "ghu_b"
    path.write_text("ghu_plain\n", encoding="utf-8")
    assert brainstem.read_borrowed_brainstem_token() == "ghu_plain"
    path.write_text("{bad", encoding="utf-8")
    assert brainstem.read_borrowed_brainstem_token() is None
    monkeypatch.setenv("OPENRAPPTER_BORROW_BRAINSTEM", "0")
    path.write_text("ghu_plain", encoding="utf-8")
    assert brainstem.read_borrowed_brainstem_token() is None


def test_github_token_borrows_before_gh_cli_and_never_saves(tmp_path, monkeypatch):
    _point_at(monkeypatch, tmp_path, json.dumps({"access_token": "ghu_borrowed"}))
    monkeypatch.setattr(brainstem, "BRAINSTEM_HOME", tmp_path / "home" / "brainstem")
    for name in ("COPILOT_GITHUB_TOKEN", "GITHUB_TOKEN", "GH_TOKEN"):
        monkeypatch.delenv(name, raising=False)

    def no_gh(*a, **k):
        raise AssertionError("gh CLI must not be consulted when a borrowed token exists")

    monkeypatch.setattr(brainstem.subprocess, "run", no_gh)
    assert brainstem._github_token() == "ghu_borrowed"
    assert not list((tmp_path / "home").rglob("*.json"))
