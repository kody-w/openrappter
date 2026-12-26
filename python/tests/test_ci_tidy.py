import importlib.util
import json
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "ci_tidy.py"
spec = importlib.util.spec_from_file_location("ci_tidy", SCRIPT)
ci_tidy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ci_tidy)


def run(id, event, sha, status="queued", branch="topic"):
    return {"id": id, "event": event, "head_sha": sha, "status": status, "head_branch": branch}


def test_picks_only_runs_nobody_waits_for():
    runs = [
        run(1, "pull_request", "open"),
        run(2, "pull_request", "replaced"),
        run(3, "pull_request", "closed", "in_progress"),
        run(4, "push", "tip", branch="main"),
        run(5, "push", "old", branch="main"),
        run(6, "push", "old", "in_progress", "main"),
        run(7, "workflow_dispatch", "old", branch="main"),
        run(8, "push", "old", branch="other"),
    ]
    assert [r["id"] for r, _ in ci_tidy.outdated(runs, {"open"}, "tip")] == [2, 3, 5]


def turn(hours=1, **more):
    return json.dumps({"created_at": (datetime.now(timezone.utc) - timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ"), **more})


def answers(calls, fail=None, ended={}):
    def gh(*args):
        calls.append(args)
        path = " ".join(args)
        if fail and fail in path:
            raise subprocess.CalledProcessError(1, "gh", stderr="HTTP 500")
        if "/cancel" in path or "/rerun" in path:
            return ""
        if "/pulls?state=open&base=main" in path:
            return ended.get("pulls", "")
        if "ci.yml/runs?head_sha=" in path and "status=" not in path:
            return ended.get("checked", "")
        if "mac-proof.yml/runs?head_sha=" in path:
            return ended.get("own " + path.split("head_sha=")[1].split("&")[0], "")
        if "mac-proof.yml/runs" in path:
            return ended.get("night", turn(id=8, status="in_progress", run_attempt=1, head_sha="tip"))
        if "trouble.yml/runs" in path:
            return ended.get("trouble", turn())
        if "/dispatches" in path:
            return ""
        if "/annotations" in path and isinstance(ended.get("annotations"), dict):
            return ended["annotations"].get(path.split("check-runs/")[1].split("/")[0], "")
        if "status=completed" in path or "/jobs?" in path or "/annotations" in path:
            return ended.get(path.split("/")[-1].split("?")[0].split(" ")[0] if "head_sha" not in path
                             else path.split("head_sha=")[1].split("&")[0], "")
        if "status=queued" in path:
            return json.dumps(run(1, "pull_request", "open")) + "\n" + json.dumps(run(2, "pull_request", "gone")) + "\n"
        if "status=in_progress" in path:
            return ""
        return '"open"\n' if "/pulls" in path else "tip\n"
    return gh


def cancelled(calls):
    return [args[-1] for args in calls if args[-1].endswith("/cancel")]


@pytest.mark.parametrize("flags, expected", [([], ["repos/o/r/actions/runs/2/cancel"]), (["--dry-run"], [])])
def test_cancels_the_outdated_run_unless_asked_only_to_look(monkeypatch, flags, expected):
    calls = []
    monkeypatch.setattr(ci_tidy, "gh", answers(calls))
    monkeypatch.setattr("sys.argv", ["ci_tidy.py", "--repo", "o/r", *flags])
    ci_tidy.main()
    assert cancelled(calls) == expected


@pytest.mark.parametrize("question", ["/pulls", "commits/main", "status=in_progress"])
def test_a_failed_question_cancels_nothing(monkeypatch, question):
    calls = []
    monkeypatch.setattr(ci_tidy, "gh", answers(calls, question))
    monkeypatch.setattr("sys.argv", ["ci_tidy.py", "--repo", "o/r"])
    with pytest.raises(subprocess.CalledProcessError):
        ci_tidy.main()
    assert cancelled(calls) == []


def test_a_refused_cancel_does_not_stop_the_pass(monkeypatch, capsys):
    monkeypatch.setattr(ci_tidy, "gh", answers([], "/cancel"))
    monkeypatch.setattr("sys.argv", ["ci_tidy.py", "--repo", "o/r"])
    ci_tidy.main()
    assert "2 unfinished, 1 outdated, 0 cancelled, 0 asked for again" in capsys.readouterr().out


def reruns(calls):
    return [args[-1] for args in calls if args[-1].endswith("/rerun")]


def finished(attempt=1, conclusion="cancelled"):
    return {
        "open": json.dumps({"id": 9, "conclusion": conclusion, "run_attempt": attempt, "head_branch": "topic"}),
        "jobs": "\n".join(json.dumps(job) for job in [
            {"id": 91, "name": "Linux", "conclusion": "success", "runner": "a"},
            {"id": 92, "name": "macOS", "conclusion": "cancelled", "runner": ""},
        ]),
    }


GAVE_UP = "The job was not acquired by Runner of type hosted even after multiple attempts"


@pytest.mark.parametrize("attempt, note, flags, expected", [
    (1, GAVE_UP, [], ["repos/o/r/actions/jobs/92/rerun"]),
    (1, GAVE_UP, ["--dry-run"], []),
    (1, "The run was canceled by someone.", [], []),
    (5, GAVE_UP, [], []),
])
def test_asks_again_only_for_a_check_no_machine_took(monkeypatch, attempt, note, flags, expected):
    calls = []
    monkeypatch.setattr(ci_tidy, "gh", answers(calls, ended={**finished(attempt), "annotations": note}))
    monkeypatch.setattr("sys.argv", ["ci_tidy.py", "--repo", "o/r", *flags])
    ci_tidy.main()
    assert reruns(calls) == expected


@pytest.mark.parametrize("sha, expected", [("open", ["repos/o/r/actions/jobs/92/rerun"]), ("tip", [])])  # Main has its night.
def test_asks_again_for_the_mac_run_of_a_pull_request(monkeypatch, sha, expected):
    calls, ended = [], finished()
    monkeypatch.setattr(ci_tidy, "gh", answers(calls, ended={f"own {sha}": ended["open"], "jobs": ended["jobs"], "annotations": GAVE_UP}))
    monkeypatch.setattr("sys.argv", ["ci_tidy.py", "--repo", "o/r"])
    ci_tidy.main()
    assert reruns(calls) == expected


@pytest.mark.parametrize("notes, expected", [
    ({"11": GAVE_UP}, ["repos/o/r/actions/jobs/31/rerun"]),
    ({"11": "The run was canceled by someone."}, []),
    ({"21": "The run was canceled by someone.", "11": GAVE_UP}, []),  # The newest word counts.
    ({"12": GAVE_UP}, []),  # That was another job, which has passed since.
])
def test_asks_for_the_second_job_too_which_the_next_attempt_only_carried_over(monkeypatch, notes, expected):
    calls = []
    job = lambda id, attempt, name, conclusion, runner="": json.dumps({"id": id, "attempt": attempt, "name": name, "conclusion": conclusion, "runner": runner})
    ended = {**finished(3), "annotations": notes, "jobs": "\n".join([
        job(11, 1, "tests", "cancelled"), job(12, 1, "install", "cancelled"),
        job(21, 2, "tests", "cancelled"), job(22, 2, "install", "success", "a"),
        job(31, 3, "tests", "cancelled"), job(32, 3, "install", "success", "a")])}
    monkeypatch.setattr(ci_tidy, "gh", answers(calls, ended=ended))
    monkeypatch.setattr("sys.argv", ["ci_tidy.py", "--repo", "o/r"])
    ci_tidy.main()
    assert reruns(calls) == expected


def test_does_not_take_an_older_note_for_a_job_that_had_a_machine_since(monkeypatch):
    jobs = [{"id": 31, "attempt": 3, "name": "tests", "conclusion": "cancelled", "runner": ""}, {"id": 21, "attempt": 2, "name": "tests", "conclusion": "failure", "runner": "a"},
            {"id": 11, "attempt": 1, "name": "tests", "conclusion": "cancelled", "runner": ""}]
    monkeypatch.setattr(ci_tidy, "lines", lambda *_: jobs)
    assert ci_tidy.unserved(ci_tidy.jobs_of("repos/o/r", 9), lambda id: GAVE_UP if id == 11 else "") == []


def test_leaves_a_run_that_passed_alone(monkeypatch):
    calls = []
    monkeypatch.setattr(ci_tidy, "gh", answers(calls, ended={**finished(conclusion="success"), "annotations": GAVE_UP}))
    monkeypatch.setattr("sys.argv", ["ci_tidy.py", "--repo", "o/r"])
    ci_tidy.main()
    assert reruns(calls) == []


@pytest.mark.parametrize("sha, status, attempt, said, runner, expected", [
    ("tip", "completed", 1, "success", "a", None),
    ("old", "completed", 1, "success", "a", None),
    ("tip", "completed", 1, "failure", "a", "jobs/93/rerun"),
    ("tip", "completed", 2, "failure", "a", None),  # Not by chance. It waits for a mend.
    ("old", "completed", 2, "failure", "a", "workflows/mac-proof.yml/dispatches"),  # The mend may be in.
    ("old", "in_progress", 1, None, "a", None),
    ("old", "completed", 1, "cancelled", "", "jobs/93/rerun"),
    ("old", "completed", 5, "cancelled", "", None),
])
def test_a_red_night_is_asked_again_without_waiting_for_the_next(monkeypatch, sha, status, attempt, said, runner, expected):
    calls = []
    night = {"night": turn(id=8, status=status, run_attempt=attempt, head_sha=sha), "annotations": GAVE_UP,
             "jobs": "\n".join(json.dumps(job) for job in [
                 {"id": 94, "name": "Start the Mac app", "conclusion": "failure", "runner": "a"},
                 {"id": 93, "name": ci_tidy.ON_A_MAC, "conclusion": said, "runner": runner}])}
    monkeypatch.setattr(ci_tidy, "gh", answers(calls, ended=night))
    monkeypatch.setattr("sys.argv", ["ci_tidy.py", "--repo", "o/r"])
    ci_tidy.main()
    asked = [args[2] for args in calls if args[:2] == ("-X", "POST") and not args[2].endswith("/cancel")]
    assert asked == ([f"repos/o/r/actions/{expected}"] if expected else [])


@pytest.mark.parametrize("tests, install, expected", [
    ("success", "cancelled", "jobs/95/rerun"),
    ("cancelled", "cancelled", "jobs/93/rerun"),  # The tests first; the next pass sees to the other.
    ("success", "failure", None),  # It had its turn.
])
def test_every_job_of_the_night_gets_a_machine(monkeypatch, tests, install, expected):
    calls = []
    night = {"night": turn(id=8, status="completed", run_attempt=1, head_sha="tip"), "annotations": GAVE_UP,
             "jobs": "\n".join(json.dumps({"id": id, "name": name, "conclusion": said, "runner": "" if said == "cancelled" else "a"}) for id, name, said in [
                 (95, "Install on a fresh Mac", install), (93, ci_tidy.ON_A_MAC, tests)])}
    monkeypatch.setattr(ci_tidy, "gh", answers(calls, ended=night))
    monkeypatch.setattr("sys.argv", ["ci_tidy.py", "--repo", "o/r"])
    ci_tidy.main()
    assert [args[2] for args in calls if args[2].endswith("/rerun")] == ([f"repos/o/r/actions/{expected}"] if expected else [])


@pytest.mark.parametrize("mac, trouble, flags, expected", [
    (25, 25, [], []),  # GitHub is only late.
    (27, 1, [], ["mac-proof.yml"]),
    (1, 27, [], ["trouble.yml"]),
    (None, None, [], ["mac-proof.yml", "trouble.yml"]),
    (27, 27, ["--dry-run"], []),
])
def test_starts_a_night_that_github_left_out(monkeypatch, mac, trouble, flags, expected):
    calls = []
    # It failed too, and main has moved on: that is no reason to ask for it twice.
    ended = {"night": turn(mac, id=8, status="completed", run_attempt=2, head_sha="old") if mac else "", "trouble": turn(trouble) if trouble else "",
             "jobs": json.dumps({"id": 93, "name": ci_tidy.ON_A_MAC, "conclusion": "failure" if mac == 27 else "success", "runner": "a"})}
    monkeypatch.setattr(ci_tidy, "gh", answers(calls, ended=ended))
    monkeypatch.setattr("sys.argv", ["ci_tidy.py", "--repo", "o/r", *flags])
    ci_tidy.main()
    assert [args[2].split("/")[-2] for args in calls if args[-1] == "ref=main"] == expected


def test_a_night_that_is_started_later_may_be_started_so():
    for workflow in ci_tidy.NIGHTLY:
        text = (SCRIPT.parents[1] / ".github" / "workflows" / workflow).read_text(encoding="utf-8")
        assert "  workflow_dispatch:\n" in text and "  schedule:\n" in text


READY = {"number": 5, "draft": False, "ref": "build/a", "sha": "fix", "repo": "o/r"}


@pytest.mark.parametrize("pull, checked, on_a_mac, flags, expected", [
    ({}, "success", None, [], ["ref=build/a"]),
    ({}, "success", None, ["--dry-run"], []),
    ({"draft": True}, "success", None, [], []),
    ({"ref": "fix/a"}, "success", None, [], []),  # Those wait for no Mac.
    ({"repo": "somebody/else"}, "success", None, [], []),
    ({"repo": None}, "success", None, [], []),  # The fork is gone.
    ({}, "failure", None, [], []),
    ({}, None, None, [], []),  # Not finished, or not begun.
    ({}, "success", "failure", [], []),  # It had its turn at this commit.
    ({}, "success", "cancelled", [], []),  # ask_again sees to that.
])
def test_a_fix_of_the_builders_gets_its_turn_on_a_mac_once(monkeypatch, pull, checked, on_a_mac, flags, expected):
    calls = []
    said = lambda conclusion: json.dumps({"id": 7, "conclusion": conclusion, "run_attempt": 5, "head_branch": "build/a"})
    ended = {"pulls": json.dumps({**READY, **pull}), "checked": said(checked), "own fix": said(on_a_mac) if on_a_mac else ""}
    monkeypatch.setattr(ci_tidy, "gh", answers(calls, ended=ended))
    monkeypatch.setattr("sys.argv", ["ci_tidy.py", "--repo", "o/r", *flags])
    ci_tidy.main()
    assert [args[-1] for args in calls if args[-1].startswith("ref=")] == expected


def test_both_scripts_know_the_night_by_its_names():
    night = (SCRIPT.parents[1] / ".github" / "workflows" / "mac-proof.yml").read_text(encoding="utf-8")
    assert f"name: {ci_tidy.ON_A_MAC}\n" in night
    well = (SCRIPT.parent / "main_is_well.py").read_text(encoding="utf-8")
    assert f'NIGHT, ON_A_MAC = "{ci_tidy.NIGHT}", "{ci_tidy.ON_A_MAC}"' in well


def test_a_draft_has_its_turn_on_a_mac_when_it_is_marked_ready():
    night = (SCRIPT.parents[1] / ".github" / "workflows" / "mac-proof.yml").read_text(encoding="utf-8")
    assert "!github.event.pull_request.draft" in night and "types: [opened, synchronize, reopened, ready_for_review]\n" in night
