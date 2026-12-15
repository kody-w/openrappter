import json
import os
import plistlib
import subprocess
import sys
import time

import pytest

from openrappter import needs, tidy
from openrappter.agents.tidy_agent import TidyAgent


@pytest.fixture(autouse=True)
def home(tmp_path, monkeypatch):
    root = tmp_path / "home"
    root.mkdir()
    monkeypatch.setenv("HOME", str(root))
    monkeypatch.setenv("TIDY_HOME_ROOT", str(root))
    monkeypatch.setenv("OPENRAPPTER_HOME", str(tmp_path / "state"))
    monkeypatch.delenv("OPENRAPPTER_NEEDS_DIR", raising=False)
    monkeypatch.setenv("LUNGS_HOME", str(tmp_path / "lungs"))
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    lsof = tmp_path / "lsof"
    lsof.write_text('#!/bin/sh\n[ "$1" = -Fn ] || exit 2\necho call >> "$0.calls"\ncat "$0.files"\n')
    lsof.chmod(0o700)
    (tmp_path / "lsof.files").touch()
    monkeypatch.setattr(tidy, "LSOF", str(lsof))
    usage = tidy.shutil._ntuple_diskusage(250 * tidy.GB, 215 * tidy.GB, 35 * tidy.GB)
    monkeypatch.setattr(tidy.shutil, "disk_usage", lambda _: usage)
    return root


def folder(path, size=100, days=0):
    path.mkdir(parents=True)
    with (path / "data").open("wb") as f:
        f.truncate(size)
    stamp = time.time() - days * tidy.DAY
    for p in (path / "data", path):
        os.utime(p, (stamp, stamp))
    return path


def paths():
    return [item["path"] for item in tidy.scan()["candidates"]]


def test_findings_and_card_limit(home, tmp_path):
    stale = folder(home / "onemachine-render", 11 * tidy.GB, 16)
    folder(home / ".old", 4 * tidy.GB, 77)
    folder(home / "recent", 2 * tidy.GB, 13)
    folder(home / "boundary", tidy.GB, 20)
    for name in (*tidy.TOOLS, ".rapp/mirror-a", ".ollama/models", ".cache",
                 "Library/Caches", ".npm/_cacache"):
        folder(home / name)
    result = tidy.scan()
    assert result["free_percent"] == 14
    assert len(result["candidates"]) == 10
    assert result["candidates"][0]["path"] == str(stale)
    assert (tmp_path / "lsof.calls").read_text() == "call\n"
    cards = tidy.suggest()
    assert len(cards) == 8 and tidy.suggest() == []
    assert cards[0]["title"] == "Free 11 GB: ~/onemachine-render (untouched 16 days)"
    assert [o["label"] for o in cards[0]["opts"]] == ["Cold-store it", "Keep", "Ask me in a week"]
    assert all(c["source"] == "tidy" for c in cards)
    assert tidy.status()["open"] == 8
    assert needs.needs_dir() == tmp_path / "state/needs"


def test_protections_and_custom_rules(home, tmp_path):
    for name in ("Documents", "Desktop", "Pictures", "Movies", "Music", ".ssh", ".gnupg",
                 ".config", ".openrappter/credentials", "Library/Other", "mySecret", "KeyChain",
                 "aTOKEN", "Credentials", ".Trash", "active", "active-other", "nested"):
        folder(home / name)
    (home / "nested/API-token").touch()
    (home / "alias").symlink_to(home / "Documents")
    (tmp_path / "lsof.files").write_text(f"p1\nn{home}/active/data\n")
    tidy._save("rules", {"cache": ["*", "Library/Other", ".openrappter/credentials"]})
    assert paths() == [str(home / "active-other")]
    tidy._save("rules", {"cache": ["../*"]})
    with pytest.raises(ValueError):
        tidy.suggest()


def test_git_safety_even_nested_and_cached(home):
    repo = folder(home / ".cache/checkout")

    def git(*args):
        subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True)

    git("init")
    git("add", "data")
    git("-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-m", "initial")
    assert paths() == []  # No upstream.
    git("branch", "remote-copy")
    git("branch", "--set-upstream-to=remote-copy")
    assert paths() == [str(home / ".cache")]
    (repo / "untracked").touch()
    assert paths() == []
    git("add", "untracked")
    git("-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-m", "local")
    assert paths() == []


def test_cache_and_partial_size(home, monkeypatch):
    cache = folder(home / ".cache")
    assert tidy.scan()["candidates"][0]["bytes"] == 100
    (cache / "second").write_bytes(b"x" * 100)
    assert tidy.scan()["candidates"][0]["bytes"] == 100
    now = time.time()
    monkeypatch.setattr(time, "time", lambda: now + tidy.DAY / 4)
    assert tidy.scan()["candidates"][0]["bytes"] == 200
    ticks = iter([0, 1, 4, 4])
    monkeypatch.setattr(time, "monotonic", lambda: next(ticks))
    item = tidy._candidate(cache, "cache", tidy.DEFAULTS, set(), {})
    assert item["bytes"] == 100 and "at least" in tidy._title(item)


def test_nested_activity_and_failed_open_file_check(home, tmp_path):
    stale = folder(home / "old", 2 * tidy.GB, 20)
    nested = folder(stale / "nested", days=20)
    os.utime(stale, (nested.stat().st_mtime, nested.stat().st_mtime))
    assert paths() == [str(stale)]
    (nested / "data").touch()
    assert paths() == []
    cache = folder(home / ".cache")
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    (tmp_path / "lsof.files").unlink()
    assert "non-zero" in tidy.settle()[0]["result"]
    assert cache.exists()


def test_keep_and_week(home, monkeypatch):
    folder(home / ".cache", 500)
    model = folder(home / ".ollama/models")
    first, second = tidy.suggest()
    assert "downloaded again" in second["ctx"]
    needs.answer(first["id"], 2, "cli")
    needs.answer(second["id"], 3, "cli")
    assert tidy.suggest() == []
    assert len(tidy.settle()) == 2 and not paths()
    now = time.time()
    monkeypatch.setattr(time, "time", lambda: now + 8 * tidy.DAY)
    assert paths() == [str(model)]


def test_trash_requires_yes_and_fresh_checks(home, tmp_path):
    cache = folder(home / ".cache")
    card, = tidy.suggest()
    assert tidy.settle() == [] and cache.exists()
    needs.answer(card["id"], 1, "cli")
    (tmp_path / "lsof.files").write_text(f"n{cache}/data\n")
    assert "Skipped" in tidy.settle()[0]["result"]
    assert cache.exists()
    (tmp_path / "lsof.files").write_text("")
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    cache.rename(home / "other")
    folder(cache)
    assert "Skipped" in tidy.settle()[0]["result"]
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    assert tidy.settle()[0]["action"] == "trash"
    assert not cache.exists() and tidy.settle() == []
    assert len(list((home / ".Trash").glob("*/data"))) == 1
    lines = (tmp_path / "state/tidy/receipts.jsonl").read_text().splitlines()
    assert len(lines) == 3 and json.loads(lines[-1])["path"] == str(cache)


@pytest.mark.parametrize("name,tool", tidy.TOOLS.items())
def test_lungs_missing_retry_and_sequence(home, tmp_path, name, tool):
    folder(home / name)
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    assert "Missing lungs" in tidy.settle()[0]["result"]
    lungs = tmp_path / "lungs"
    lungs.mkdir()
    (lungs / "lungs.py").write_text(
        "import sys, pathlib\n"
        "with pathlib.Path(__file__).with_name('calls').open('a') as f:\n"
        "    print(*sys.argv[1:], file=f)\n"
        "    if pathlib.Path(__file__).with_name('fail').exists(): sys.exit(1)\n")
    card, = tidy.suggest()
    assert "Missing lungs" in card["ctx"]
    needs.answer(card["id"], 1, "cli")
    tidy.settle()
    (lungs / "fail").touch()
    retry = next(c for c in tidy.suggest() if name in c["title"])
    needs.answer(retry["id"], 1, "cli")
    assert "non-zero" in tidy.settle()[0]["result"]
    assert (lungs / "calls").read_text().splitlines() == [
        f"land --tool {tool}", f"letgo --tool {tool}", f"land --tool {tool}"]


def test_no_unrelated_cold_release(home, tmp_path):
    old = folder(home / "rounds", 2 * tidy.GB, 17)
    lungs = tmp_path / "lungs"
    lungs.mkdir()
    (lungs / "cold.py").write_text("raise AssertionError('wrong workspace')")
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    assert "Blocked" in tidy.settle()[0]["result"] and old.exists()


def test_watch_cadence_and_lock(home, monkeypatch):
    events = []
    monkeypatch.setattr(tidy, "settle", lambda: events.append("settle") or [])
    monkeypatch.setattr(tidy, "suggest", lambda: events.append("scan") or [])
    now = time.time()
    monkeypatch.setattr(time, "time", lambda: now)

    def tick(seconds):
        assert seconds == 1800
        with pytest.raises(BlockingIOError), tidy._lock("watch"):
            pytest.fail("second instance")
        raise StopIteration

    monkeypatch.setattr(time, "sleep", tick)
    for threshold in (10, 10, 20, 10):
        with pytest.raises(StopIteration):
            tidy.watch(threshold)
        if threshold == 20:
            now += tidy.DAY
    assert events == ["settle", "scan", "settle", "settle", "scan", "settle", "scan"]


def test_cli_agent_and_launchd_dry_run(home, monkeypatch, capsys):
    from openrappter import cli

    folder(home / ".cache")
    monkeypatch.setattr(sys, "argv", ["openrappter", "tidy", "scan", "--json"])
    cli.main()
    assert json.loads(capsys.readouterr().out)["candidates"][0]["kind"] == "cache"
    agent = TidyAgent()
    assert json.loads(agent.perform(query="what's filling my disk?"))["result"]["candidates"]
    assert json.loads(agent.perform(action="settle"))["status"] == "error"
    monkeypatch.setattr(sys, "argv", ["openrappter", "tidy", "install-launchd", "--dry-run"])
    cli.main()
    xml, command = capsys.readouterr().out.split("launchctl bootstrap ")
    plist = plistlib.loads(xml.encode())
    assert plist["RunAtLoad"] and plist["KeepAlive"] and "/usr/sbin" in plist["EnvironmentVariables"]["PATH"]
    assert plist["StandardOutPath"] == plist["StandardErrorPath"] == str(tidy._log())
    assert "com.openrappter.tidy.plist" in command and not (home / "Library").exists()
