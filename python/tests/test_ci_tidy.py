import importlib.util
import json
import subprocess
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


def answers(calls, fail=None, ended={}):
    def gh(*args):
        calls.append(args)
        path = " ".join(args)
        if fail and fail in path:
            raise subprocess.CalledProcessError(1, "gh", stderr="HTTP 500")
        if "/cancel" in path or "/rerun" in path:
            return ""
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


def test_leaves_a_run_that_passed_alone(monkeypatch):
    calls = []
    monkeypatch.setattr(ci_tidy, "gh", answers(calls, ended={**finished(conclusion="success"), "annotations": GAVE_UP}))
    monkeypatch.setattr("sys.argv", ["ci_tidy.py", "--repo", "o/r"])
    ci_tidy.main()
    assert reruns(calls) == []
