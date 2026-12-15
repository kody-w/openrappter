import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

import pytest

from openrappter import needs
from openrappter.agents.climb_agent import ClimbAgent


ENGINE = """\
import json, os, signal, sys, time
from pathlib import Path

action, folder, *args = sys.argv[1:]
root = Path(folder)
path = root / "climb.json"

def save(**values):
    data.update(values)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data))
    tmp.replace(path)

if action == "new":
    root.mkdir(parents=True)
    data = {}
    save(state="ready", args=args, base_branch="climb/stream-chat")
elif action == "status":
    data = json.loads(path.read_text())
    print(json.dumps({"state": data["state"]}, indent=2))
    print("  0 baseline fail yesterday")
    print("  1 round PASS today")
else:
    data = json.loads(path.read_text())
    def pause(*_):
        save(state="paused")
        sys.exit(130)
    signal.signal(signal.SIGINT, pause)
    save(state="running", spent_s=90, sid=os.getsid(0), muscle=os.environ["DOUBLEJUMP_MUSCLE"],
         guard=os.environ["GUARD_STATE"], authenticated=os.getenv("GH_TOKEN") == "fake-token")
    time.sleep(float(os.getenv("DELAY", ".05")))
    code = int(os.getenv("RESULT", "0"))
    save(state={0:"done", 75:"budget", 76:"done", 77:"muscle-failed"}[code])
    if not code:
        print("pull request: https://github.com/example/project/pull/42")
    sys.exit(code)
"""


def call(action, **args):
    return json.loads(ClimbAgent().execute(action=action, **args))


def propose(**args):
    return call("propose", repo="repo", judge="stream", goal="Stream chat", **args)


@pytest.fixture(autouse=True)
def setup(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    for key, folder in (("OPENRAPPTER_HOME", "home"), ("OPENRAPPTER_NEEDS_DIR", "needs"),
                        ("DOUBLEJUMP_HOME", "engine"), ("CLIMB_JUDGES", "judges")):
        monkeypatch.setenv(key, str(tmp_path / folder))
    engine = tmp_path / "engine"
    engine.mkdir()
    (engine / "doublejump.py").write_text(ENGINE)
    gh = engine / "gh"
    gh.write_text('#!/bin/sh\n[ "$*" = "auth token --user kody-w" ] && echo fake-token\n')
    gh.chmod(0o700)
    monkeypatch.setenv("PATH", str(engine) + os.pathsep + os.environ["PATH"])
    judge = Path("judges/stream")
    judge.mkdir(parents=True)
    script = judge / "judge.sh"
    script.write_text("exit 1\n")
    proof = dict(schema="climb-judge-proof/1", goal="Stream chat",
                 pins={"judge.sh": hashlib.sha256(script.read_bytes()).hexdigest()},
                 baseline={"result": "fail"}, positive_control={"result": "pass"})
    (judge / "JUDGE-PROOF.json").write_text(json.dumps(proof))
    subprocess.run(["git", "init", "-q", "-b", "main", "repo"], check=True)
    subprocess.run(["git", "-C", "repo", "fast-import", "--quiet"], check=True,
                   input=b"commit refs/heads/main\ncommitter Tester <test@example.org> 1000000000 +0000\n"
                         b"data 4\nseed\nM 100644 inline .gitignore\ndata 13\nnode_modules\n\ndone\n")
    Path("repo/typescript/node_modules").mkdir(parents=True)


@pytest.mark.parametrize("problem", ["JUDGE-PROOF.json", "pin", "baseline", "positive_control", "8h"])
def test_refuses(problem):
    path = Path("judges/stream/JUDGE-PROOF.json")
    proof = json.loads(path.read_text())
    if problem == path.name:
        path.unlink()
    elif problem == "pin":
        path.with_name("judge.sh").write_text("exit 0")
    elif problem in proof:
        proof[problem]["result"] = "pass" if problem == "baseline" else "fail"
        path.write_text(json.dumps(proof))
    result = propose(budget="481m" if problem == "8h" else "6h")
    assert result["status"] == "error" and problem in result["message"]
    assert not needs.list_open()
    assert call("judges")["judges"][0]["valid"] == (problem == "8h")


def test_approval_required_and_rechecked():
    proposal = propose()
    slug = proposal["slug"]
    assert call("resume", slug=slug)["status"] == "error"
    assert not call("settle")["results"]
    needs.answer(proposal["card_id"], 2, "cli")
    assert call("settle")["results"][0]["outcome"] == "discarded"
    needs.answer(propose()["card_id"], 1, "cli")
    Path("judges/stream/judge.sh").write_text("changed")
    assert "pin" in call("settle")["message"]
    assert not Path("repo-climbs").exists()


def test_existing_branch_is_not_reused():
    needs.answer(propose()["card_id"], 1, "cli")
    subprocess.run(["git", "-C", "repo", "branch", "climb/stream-chat"], check=True)
    result = call("settle")
    assert result["status"] == "error" and "climb/stream-chat" in result["message"]
    assert not Path("engine/runs").exists()


def wait(state, alive=False):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        status = call("status", slug="stream-chat")["climbs"][0]
        if status["state"] == state and status["alive"] == alive:
            return status
        time.sleep(.02)
    pytest.fail(str(status))


def start():
    proposal = propose()
    card = needs.get(proposal["card_id"])
    assert card["title"] == "Climb overnight: Stream chat?"
    assert [opt["label"] for opt in card["opts"]] == ["Start the climb", "Not now"]
    assert "climb/stream-chat" in card["ctx"] and "6h" in card["ctx"]
    needs.answer(card["id"], 1, "cli")
    return call("settle")["results"][0]["pid"]


def test_run_and_report(tmp_path):
    judge = tmp_path / "judges/stream"

    def hashes():
        return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in judge.iterdir()}

    before = hashes()
    pid = start()
    status = wait("done")
    work = tmp_path / "repo-climbs/stream-chat"
    assert (work / "typescript/node_modules").readlink() == tmp_path / "repo/typescript/node_modules"
    assert subprocess.check_output(["git", "-C", work, "branch", "--show-current"]).strip() == b"climb/stream-chat"
    config = json.loads(Path("engine/runs/stream-chat/climb.json").read_text())
    assert config["args"] == ["--goal", "Stream chat", "--proof", f"bash {judge}/judge.sh",
                              "--budget", "6h", "--workdir", str(work), "--pin", str(judge), "--pr"]
    assert config["base_branch"] == "main" and config["branch"] == "climb/stream-chat"
    assert config["sid"] == pid and config["authenticated"]
    assert config["muscle"] == str(tmp_path / "engine/guard-muscle.sh")
    assert config["guard"] == str(tmp_path / "engine/runs/stream-chat.guard")
    assert status["rounds"] == 1 and status["last_proof"] == "PASS"
    assert status["minutes_used"] == 1.5 and status["budget_minutes"] == 360
    assert status["pr_url"] == "https://github.com/example/project/pull/42"
    call("report")
    card, = needs.list_open()
    assert card["title"] == "Climb passed: Stream chat" and card["ctx"] == status["pr_url"]
    assert card["opts"] == [{"label": "Seen"}]
    assert not call("report")["results"]
    assert hashes() == before
    assert "fake-token" not in Path("home/climbs/receipts.jsonl").read_text()


def test_stop_and_resume(monkeypatch):
    monkeypatch.setenv("DELAY", "3")
    pid = start()
    wait("running", True)
    assert "running" in propose()["message"]
    assert call("stop", slug="stream-chat")["status"] == "success"
    wait("paused")
    assert not call("report")["results"]
    monkeypatch.setenv("DELAY", ".05")
    assert call("resume", slug="stream-chat")["pid"] != pid
    wait("done")


def test_pass_without_pr(monkeypatch):
    monkeypatch.setenv("RESULT", "76")
    start()
    assert wait("done")["pr_url"] is None
    call("report")
    card, = needs.list_open()
    assert card["title"] == "Climb passed: Stream chat"
    assert "No pull request" in card["ctx"]


@pytest.mark.parametrize("code, reason", [(75, "budget ended"), (77, "no progress"), (77, "outside sandbox")])
def test_try_again(monkeypatch, code, reason):
    monkeypatch.setenv("RESULT", str(code))
    pid = start()
    wait("budget" if code == 75 else "muscle-failed")
    if reason == "outside sandbox":
        alarm = Path("engine/runs/stream-chat.guard/ALARM")
        alarm.parent.mkdir()
        alarm.write_text(reason)
        assert call("status")["climbs"][0]["alarm"] == reason
    call("report")
    card, = needs.list_open()
    assert card["title"] == "Climb stopped: " + reason
    assert [o["label"] for o in card["opts"]] == ["Seen", "Try again"]
    assert not call("report")["results"]
    needs.answer(card["id"], 2, "cli")
    monkeypatch.setenv("RESULT", "0")
    assert call("settle")["results"][0]["pid"] != pid
    wait("done")
    assert not call("settle")["results"]


def test_cli():
    result = subprocess.check_output([sys.executable, "-m", "openrappter.cli", "climb", "judges"],
                                     cwd=Path(__file__).resolve().parents[1])
    assert json.loads(result)["judges"][0]["goal"] == "Stream chat"
