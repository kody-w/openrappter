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
    monkeypatch.delenv("LUNGS_PACKS", raising=False)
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


@pytest.fixture
def lungs(tmp_path, monkeypatch):
    monkeypatch.setenv("LUNGS_PYTHON", sys.executable)
    monkeypatch.setenv("PYTHONPYCACHEPREFIX", str(tmp_path / "pycache"))
    root = tmp_path / "lungs"
    root.mkdir()
    script = """
import json, sys
from pathlib import Path
root = Path(__file__).parent
step, *args = sys.argv[1:]
with (root / 'calls').open('a') as f:
    print(json.dumps(sys.argv[1:]), file=f)
assert Path(__file__).name == ('cold.py' if step in ('stage', 'release') else 'lungs.py')
if step == 'stage':
    data = dict(kind='folder', staged=2, of=4, held=2, holds={'repo':'git: no upstream', 'busy':'open file'},
                outcome='staged 2 of 4')
elif step == 'land':
    data = dict(spec='lungs-land/1', tag='pack1', landed=1, verify={'ok': True},
                outcome='landed 1 session(s) as pack1, verified')
    if (root / 'multi').exists():
        del data['tag']
        data['tags'] = ['pack1', 'pack2']
    if (root / 'quiet').exists():
        data = dict(landed=0, outcome='nothing new has gone quiet')
elif step == 'restore':
    dest = Path(args[3])
    (dest / 'manifest.json').write_text(args[1])
    data = dict(ok=True, bad=[])
elif step == 'release':
    dest = Path(args[4])
    tags = sorted(p.read_text() for p in dest.rglob('manifest.json'))
    assert tags == (['pack1', 'pack2'] if (root / 'multi').exists() else ['pack1'])
    data = dict(kind='folder', released=1, of=2, kept_count=1, kept=[['changed','changed since staging']],
                tags=tags, dry_run=False, outcome='released 1 of 2')
elif step == 'letgo':
    data = dict(spec='lungs-letgo/1', proven=1, dry_run=False, evicted_bytes=123,
                outcome='let go of 1 landed session(s), 123 bytes (to the Trash)')
if (root / ('fail-' + step)).exists():
    data = dict(ok=False, error='shelf offline')
if (root / 'refuse').exists() and step == 'release':
    data = dict(released=0, of=0, outcome='refused: missing or mismatched folder index (0 of 0)')
print('working')
print(json.dumps(data, indent=None if step in ('stage', 'release') else 1))
"""
    for name in ("lungs.py", "cold.py"):
        (root / name).write_text(script)
    return root


def calls(lungs):
    return [json.loads(line) for line in (lungs / "calls").read_text().splitlines()]


def test_findings_and_card_limit(home, tmp_path):
    stale = folder(home / "onemachine-render", 11 * tidy.GB, 16)
    folder(home / ".old", 4 * tidy.GB, 77)
    folder(home / "recent", 2 * tidy.GB, 6)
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
    assert paths() == [str(home / ".cache")]  # No upstream.
    git("branch", "remote-copy")
    git("branch", "--set-upstream-to=remote-copy")
    assert paths() == [str(home / ".cache")]
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    git("-c", "user.name=test", "-c", "user.email=test@example.org",
        "commit", "--allow-empty", "-m", "synced")
    git("branch", "-f", "remote-copy", "HEAD")
    assert "git state changed" in tidy.settle()[0]["result"]
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    (repo / "untracked").touch()
    assert "git state changed" in tidy.settle()[0]["result"]
    assert paths() == [str(home / ".cache")]
    git("add", "untracked")
    git("-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "-m", "local")
    assert paths() == [str(home / ".cache")]


def test_only_here_git_requires_stale_size_and_newest_mtime(home, monkeypatch, lungs):
    active = folder(home / "Wildhaven", 5 * tidy.GB)
    small = folder(home / "tiny", 50_000_000)
    repo = folder(home / "onemachine-render", 11_600_000_000)
    for path in (active, small, repo):
        (path / ".git").mkdir()
    now = time.time()
    monkeypatch.setattr(time, "time", lambda: now + 16 * tidy.DAY)
    os.utime(active / "data", (now + 9 * tidy.DAY,) * 2)
    report = tidy.scan()
    skipped = {s["path"]: s["reason"] for s in report["skipped"]}
    assert skipped[str(active)] == "active git work"
    assert skipped[str(small)] == "too small"
    item, = report["candidates"]
    assert item["kind"] == "only-here-git" and item["action"] == "Cold-store the rest"
    card, = tidy.suggest()
    assert card["title"] == "Free 11.6 GB: ~/onemachine-render (untouched 16 days)"
    assert card["opts"][0]["label"] == "Cold-store the rest"
    assert "git work that exists only here stays put" in card["ctx"].lower()
    needs.answer(card["id"], 1, "cli")
    assert tidy.settle()[0]["held"] == 2
    assert [tidy.settle()[0]["step"] for _ in range(3)] == ["land", "restore", "release"]
    assert repo.exists()


def test_explicit_kinds_own_nested_git_and_grouped_children(home):
    for name in (".cache/uv", ".ollama/models", ".copilot/session-state"):
        (folder(home / name) / ".git").mkdir()
    tidy._save("rules", {"cache": [".cache/uv", ".cache", ".copilot/session-state"]})
    items = tidy.scan()["candidates"]
    assert {i["path"]: i["kind"] for i in items} == {
        str(home / ".cache"): "cache", str(home / ".ollama/models"): "refetchable",
        str(home / ".copilot/session-state"): "ai-exhaust"}
    group = next(i for i in items if i["kind"] == "cache")
    assert [c["path"] for c in group["children"]] == [str(home / ".cache/uv")]


@pytest.mark.parametrize("custom_packs", [False, True])
def test_cold_storage_work_areas_are_never_candidates(home, monkeypatch, custom_packs):
    names = [".lungs-staging", ".lungs-other", ".lungs-packs", ".exhaust-keys-repo",
             "Wildhaven/lungs-dev", "Wildhaven/exhaust-tools", "state"]
    if custom_packs:
        names.append("archive/packs")
        monkeypatch.setenv("LUNGS_PACKS", str(home / "archive/packs"))
    for name in names:
        folder(home / name, 2 * tidy.GB, 16)
    monkeypatch.setenv("OPENRAPPTER_HOME", str(home / "state"))
    tidy._save("rules", {"cache": names})
    report = tidy.scan()
    assert not report["candidates"]
    skipped = {s["path"]: s["reason"] for s in report["skipped"]}
    for name in [*names, "Wildhaven"]:
        assert skipped[str(home / name)] == "cold storage's own work area"


def test_cache_and_partial_size(home, monkeypatch):
    cache = folder(home / ".cache/app")
    assert tidy.scan()["candidates"][0]["bytes"] == 100
    (cache / "second").write_bytes(b"x" * 100)
    assert tidy.scan()["candidates"][0]["bytes"] == 100
    now = time.time()
    monkeypatch.setattr(time, "time", lambda: now + tidy.DAY / 4)
    assert tidy.scan()["candidates"][0]["bytes"] == 200
    tidy._save("rules", {"budget_seconds": 1e-12})
    tidy._save("sizes", {})
    item, = tidy.scan()["candidates"]
    assert item["bytes"] == 100 and "at least" in tidy._title(item)


def test_partial_stale_and_full_recheck(home):
    old = folder(home / "old", 2 * tidy.GB, 8)
    tidy._save("rules", {"budget_seconds": 1e-12})
    card, = tidy.suggest()
    assert "at least 2 GB" in card["title"] and "sampled" in card["ctx"]
    needs.answer(card["id"], 1, "cli")
    (old / "recent").touch()
    os.utime(old, (old.joinpath("data").stat().st_mtime,) * 2)
    assert "too recent" in tidy.settle()[0]["result"]
    assert old.exists()


def test_missing_stale_target_is_reasked_when_restored(home):
    old = folder(home / "old", 2 * tidy.GB, 8)
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    moved = old.rename(home / "other")
    assert "not found" in tidy.settle()[0]["result"]
    moved.rename(old)
    card, = tidy.suggest()
    assert "Previous attempt: Skipped: not found" in card["ctx"]


def test_sensitive_inside_cold_but_not_trash(home):
    sessions = folder(home / ".copilot/session-state")
    cache = folder(home / ".cache/app")
    for path in (sessions, cache):
        (path / "credentials.json").touch()
    folder(home / "secret-project", 2 * tidy.GB, 12)
    card, = tidy.suggest()
    assert ".copilot/session-state" in card["title"]
    assert "contains files named like credentials; the packer refuses real secrets" in card["ctx"]
    skipped = {s["path"]: s["reason"] for s in tidy.scan()["skipped"]}
    assert skipped[str(cache)] == skipped[str(home / "secret-project")] == "sensitive name"


@pytest.mark.parametrize("name", ["Library/Caches", ".cache"])
def test_cache_group_acts_only_on_approved_safe_children(home, tmp_path, name):
    root = home / name
    active = folder(root / "active", tidy.GB)
    idle = folder(root / "idle", 900_000_000)
    (tmp_path / "lsof.files").write_text(f"n{active}/data\n")
    card, = tidy.suggest()
    assert card["title"] == f"Free 1.9 GB: ~/{name} (app caches, rebuilt on demand)"
    new = folder(root / "new")
    needs.answer(card["id"], 1, "cli")
    result = tidy.settle()[0]["result"]
    assert "open files" in result and "Moved" in result
    assert active.exists() and new.exists() and not idle.exists()
    retry, = tidy.suggest()
    assert "Previous attempt" in retry["ctx"]


def test_trash_unbounded_sensitive_and_missing_recheck(home):
    tidy._save("rules", {"budget_seconds": 1e-12})
    cache = folder(home / ".cache/app")
    missing = folder(home / ".cache/missing")
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    folder(cache / "deep/inside/secret")
    missing.rename(home / "moved")
    result = tidy.settle()[0]["result"]
    assert "sensitive name" in result and "not found" in result
    assert cache.exists()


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
    assert {"kept", "snoozed"} <= {s["reason"] for s in tidy.scan()["skipped"]}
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
    assert cache.exists() and not (cache / "data").exists() and tidy.settle() == []
    assert len(list((home / ".Trash").glob("data-*"))) == 1
    lines = (tmp_path / "state/tidy/receipts.jsonl").read_text().splitlines()
    assert len(lines) == 3 and json.loads(lines[-1])["path"] == str(cache)


@pytest.mark.parametrize("name,tool", tidy.TOOLS.items())
def test_ai_land_and_letgo(home, tmp_path, lungs, name, tool):
    folder(home / name)
    (tmp_path / "lsof.files").write_text(f"n{home}/{name}/data\n")
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    land, letgo = tidy.settle()
    assert land["lungs"]["tag"] == "pack1" and letgo["lungs"]["evicted_bytes"] == 123
    assert calls(lungs) == [["land", "--tool", tool], ["letgo", "--tool", tool, "--older-than", "0"]]
    assert not tidy.settle()


def test_ai_failure_gates_letgo_and_retries_only_failed_step(home, lungs):
    folder(home / ".codex/sessions")
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    (lungs / "fail-land").touch()
    assert "shelf offline" in tidy.settle()[0]["result"]
    assert [c[0] for c in calls(lungs)] == ["land"]
    (lungs / "fail-land").unlink()
    (lungs / "quiet").touch()
    (lungs / "fail-letgo").touch()
    land, letgo = tidy.settle()
    assert land["lungs"]["landed"] == 0 and letgo["attempt"] == 1
    (lungs / "fail-letgo").unlink()
    assert tidy.settle()[0]["lungs"]["proven"] == 1
    assert [c[0] for c in calls(lungs)] == ["land", "land", "letgo", "letgo"]


def test_staged_landings_do_not_consume_another_approval(home, lungs):
    first = folder(home / "first", 3 * tidy.GB, 17)
    second = folder(home / "second", 2 * tidy.GB, 17)
    for card in tidy.suggest():
        needs.answer(card["id"], 1, "cli")
    for _ in range(3):
        tidy.settle()
    assert [c[0] for c in calls(lungs)] == ["stage", "land", "restore", "stage"]
    assert [c[3] for c in calls(lungs) if c[0] == "stage"] == [str(first), str(second)]


def test_folder_pipeline(home, tmp_path, lungs):
    old = folder(home / "old runs", 2 * tidy.GB, 17)
    tidy._save("rules", {"stale_days": 12})
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    stage, = tidy.settle()
    assert stage["held"] == 2 and not tidy.suggest()
    assert tidy.settle()[0]["lungs"]["tag"] == "pack1"
    assert tidy.settle()[0]["lungs"]["ok"]
    fetched, = (tmp_path / "state/tidy/fetched").iterdir()
    release, = tidy.settle()
    assert release["held"] == 3 and release["lungs"]["released"] == 1
    assert not fetched.exists() and not tidy.settle()
    assert calls(lungs) == [
        ["stage", "folder", "--path", str(old), "--quiet-days", "12"],
        ["land", "--tool", "staged"],
        ["restore", "--tag", "pack1", "--into", str(fetched)],
        ["release", "folder", "--path", str(old), "--fetched", str(fetched)]]
    assert "released 1 of 2" in tidy._log().read_text()


def test_retry_only_failed_tag_and_refused_release(home, lungs):
    folder(home / "old", 2 * tidy.GB, 17)
    (lungs / "multi").touch()
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    for step in ("stage", "land", "restore"):
        assert tidy.settle()[0]["step"] == step
    (lungs / "fail-restore").touch()
    assert "shelf offline" in tidy.settle()[0]["result"]
    assert not tidy.suggest()
    (lungs / "fail-restore").unlink()
    assert tidy.settle()[0]["lungs"]["ok"]
    (lungs / "refuse").touch()
    assert "refused" in tidy.settle()[0]["result"]
    (lungs / "refuse").unlink()
    assert tidy.settle()[0]["lungs"]["released"] == 1
    assert [c[2] for c in calls(lungs) if c[0] == "restore"] == ["pack1", "pack2", "pack2"]
    assert [c[0] for c in calls(lungs)] == ["stage", "land", "restore", "restore", "restore",
                                          "release", "release"]


def test_reask_resumes_after_three_failures(home, lungs):
    folder(home / "old", 2 * tidy.GB, 17)
    (lungs / "quiet").touch()
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    tidy.settle()
    for attempt in range(1, 4):
        assert not tidy.suggest()
        assert tidy.settle()[0]["attempt"] == attempt
    assert not tidy.settle()
    retry, = tidy.suggest()
    assert "nothing new has gone quiet" in retry["ctx"]
    (lungs / "quiet").unlink()
    needs.answer(retry["id"], 1, "cli")
    assert tidy.settle()[0]["step"] == "land"
    assert [c[0] for c in calls(lungs)] == ["stage"] + ["land"] * 4


def test_released_trash_only_approved_old_directories(home):
    trash = home / ".Trash"
    old = folder(trash / "lungs-released-1", tidy.GB, 8)
    other = folder(trash / "lungs-released-2", tidy.GB, 10)
    recent = folder(trash / "lungs-released-3", days=6)
    unrelated = folder(trash / "other", days=12)
    (trash / "lungs-released-link").symlink_to(unrelated)
    card, = tidy.suggest()
    assert card["title"] == "Free 2 GB: copies already safe in cold storage, waiting in the Trash"
    assert [o["label"] for o in card["opts"]] == ["Empty them", "Keep for now", "Ask me in a week"]
    late = folder(trash / "lungs-released-late", days=9)
    other.rename(trash / "moved")
    other.symlink_to(unrelated)
    needs.answer(card["id"], 1, "cli")
    assert "unsafe Trash entry" in tidy.settle()[0]["result"]
    assert not old.exists()
    assert all(p.exists() for p in (other, recent, unrelated, late))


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


def test_cli_agent_and_launchd_dry_run(home, tmp_path, monkeypatch, capsys):
    from openrappter import cli

    folder(home / ".cache")
    folder(home / ".rapp/hub", 20)
    folder(home / "Documents")
    folder(home / "little")
    folder(home / "recent", 2 * tidy.GB)
    active = folder(home / "active", 2 * tidy.GB, 12)
    (tmp_path / "lsof.files").write_text(f"n{active}/data\n")
    monkeypatch.setattr(sys, "argv", ["openrappter", "tidy", "scan", "--json"])
    cli.main()
    report = json.loads(capsys.readouterr().out)
    assert [i["kind"] for i in report["candidates"]] == ["cache", "refetchable"]
    assert {"personal folder", "too small", "too recent", "open files", "not found"} <= {
        s["reason"] for s in report["skipped"]}
    for i in range(16):
        folder(home / f"old-{i}", (i + 2) * tidy.GB, 16)
    monkeypatch.setattr(sys, "argv", ["openrappter", "tidy", "scan"])
    cli.main()
    lines = capsys.readouterr().out.splitlines()
    assert len(lines) == 17
    assert lines[1] == "Free 17 GB: ~/old-15 (untouched 16 days)  [cold-store]"
    assert lines[-2] == "Free 3 GB: ~/old-1 (untouched 16 days)  [cold-store]"
    assert lines[-1] == f"Skipped: {len(report['skipped'])} folders (use --all to list)"
    monkeypatch.setattr(sys, "argv", ["openrappter", "tidy", "scan", "--all"])
    cli.main()
    candidates, skipped = capsys.readouterr().out.split("Skipped:")
    assert candidates.count("Free ") == 15
    for skip in report["skipped"]:
        assert f"{skip['path']} - {skip['reason']}" in skipped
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


def test_git_bookkeeping_does_not_make_an_untouched_repo_look_active(tmp_path, monkeypatch):
    """A background fetch touching .git/FETCH_HEAD must not hide a stale folder."""
    import os, time
    from openrappter import tidy
    root = tmp_path / "home"; repo = root / "old-render" / "proj"
    (repo / ".git").mkdir(parents=True)
    big = repo / "out.bin"; big.write_bytes(b"x" * 2048)
    old = time.time() - 60 * 86400
    os.utime(big, (old, old))
    (repo / ".git" / "FETCH_HEAD").write_text("fresh")  # touched just now
    info = tidy._measure(root / "old-render", None, {})
    assert (time.time() - info["newest"]) / 86400 > 59


def test_developer_caches_are_narrow_and_rechecked(home, tmp_path):
    developer = home / "Library/Developer"
    build = folder(developer / "Xcode/DerivedData", 300)
    sims = folder(developer / "CoreSimulator/Caches", 200)
    archives = folder(developer / "Xcode/Archives", 2 * tidy.GB, 30)
    devices = folder(developer / "CoreSimulator/Devices", 2 * tidy.GB, 30)
    assert paths() == [str(build), str(sims)]
    for card in tidy.suggest():
        needs.answer(card["id"], 1, "cli")
    (tmp_path / "lsof.files").write_text(f"n{sims}/data\n")
    tidy.settle()
    assert not build.exists() and sims.exists() and archives.exists() and devices.exists()
    assert not paths()


def test_old_dependencies_are_separate_from_project_and_rechecked(home):
    project = home / "src/work/app"
    modules = folder(project / "node_modules", 2 * tidy.GB, 30)
    env = folder(project / ".venv", 500, 21)
    fresh = folder(project / "venv", 400, 2)
    assert paths() == [str(modules), str(env)]
    cards = tidy.suggest()
    assert "reinstall" in cards[0]["ctx"].lower()
    for card in cards:
        needs.answer(card["id"], 1, "cli")
    (env / "new.py").touch()
    tidy.settle()
    assert not modules.exists() and env.exists() and fresh.exists()
    assert project.exists() and not paths()


def test_dependencies_skip_unsafe_and_incomplete_trees(home, tmp_path):
    folder(home / "Documents/code/node_modules", 2 * tidy.GB, 30)
    folder(home / "src/.ssh/.venv", days=30)
    private = folder(home / "src/private/node_modules", days=30)
    (private / ".env").touch()
    busy = folder(home / "busy/node_modules", days=30)
    (tmp_path / "lsof.files").write_text(f"n{busy}/data\n")
    local = folder(home / "other/.venv", days=30)
    (local / ".git").mkdir()
    (home / "src/node_modules").symlink_to(home / "Documents")
    assert not paths()
    folder(home / "old/.venv", days=30)
    tidy._save("rules", {"budget_seconds": 0})
    assert not paths()


def test_kept_dependency_does_not_hide_its_siblings(home):
    first = folder(home / "src/app/node_modules", 300, 20)
    second = folder(home / "src/server/.venv", 200, 20)
    tidy._save("decisions", {str(first): "keep"})
    assert paths() == [str(second)]
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")
    tidy.settle()
    assert first.exists() and not second.exists()


def test_duplicate_downloads_compare_content_and_keep_newest(home, tmp_path):
    downloads = home / "Downloads"
    downloads.mkdir()
    stamp = time.time() - 15 * tidy.DAY
    for name in ("installer.dmg", "copy.dmg", "other.dmg", "access.key", "busy", "unfinished.part"):
        path = downloads / name
        path.write_bytes(b"abc" if name != "other.dmg" else b"xyz")
        os.utime(path, (stamp, stamp))
    (tmp_path / "lsof.files").write_text(f"n{downloads}/busy\n")
    (downloads / "link").symlink_to(downloads / "installer.dmg")
    original = downloads / "new.dmg"
    original.write_bytes(b"abc")
    assert set(paths()) == {str(downloads / name) for name in ("installer.dmg", "copy.dmg")}
    cards = tidy.suggest()
    assert all(str(original) in card["ctx"] for card in cards)
    for card in cards:
        needs.answer(card["id"], 1, "cli")
    original.write_bytes(b"def")
    assert all("download changed" in r["result"] for r in tidy.settle())
    assert (downloads / "installer.dmg").exists() and (downloads / "copy.dmg").exists()
    original.write_bytes(b"abc")
    for card in tidy.suggest():
        needs.answer(card["id"], 1, "cli")
    assert all("Moved" in r["result"] for r in tidy.settle())
    assert original.exists() and not paths()


def test_download_scan_avoids_unique_and_recent_reads(home, monkeypatch):
    downloads = home / "Downloads"
    downloads.mkdir()
    for name, data in (("one", b"a"), ("two", b"a"), ("three", b"bbb")):
        (downloads / name).write_bytes(data)
    os.utime(downloads / "three", (1, 1))
    monkeypatch.setattr(tidy, "_digest", lambda *args: pytest.fail("unnecessary file read"))
    assert not paths()


def test_duplicate_rechecks_original_after_open_file_scan(home, monkeypatch):
    downloads = home / "Downloads"
    downloads.mkdir()
    original = downloads / "original"
    copy = downloads / "copy"
    for path in (original, copy):
        path.write_bytes(b"same")
    os.utime(copy, (1, 1))
    needs.answer(tidy.suggest()[0]["id"], 1, "cli")

    def changed():
        original.write_bytes(b"changed")
        return set()

    monkeypatch.setattr(tidy, "_open_files", changed)
    assert "download changed" in tidy.settle()[0]["result"]
    assert copy.exists()


def test_timestamp_fallback_and_future_dates(home):
    future = folder(home / ".cache/future", days=-100)
    item, = tidy.scan()["candidates"]
    assert item["days"] == item["children"][0]["days"] == 0
    os.utime(future / "data", (0, 0))
    assert tidy.scan()["candidates"][0]["days"] == 0
    repo = home / "repo"
    folder(repo / ".git", 2 * tidy.GB, 90)
    assert str(repo) not in paths()
