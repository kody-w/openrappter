import importlib.util
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "main_is_well.py"
spec = importlib.util.spec_from_file_location("main_is_well", SCRIPT)
well = importlib.util.module_from_spec(spec)
spec.loader.exec_module(well)


@pytest.mark.parametrize("answers, expected", [
    (["success"], ("well", [])),
    ([None, "cancelled", "success"], ("well", [])),
    (["success", "failure"], ("well", [])),  # Mended since.
    (["failure", "success"], ("broken", ["c0"])),
    ([None, "failure", "success"], ("broken", ["c1"])),
    (["cancelled", "timed_out", "cancelled", None, "success"], ("broken", ["c1", "c2", "c3"])),
    (["skipped", "failure", "skipped"], ("broken", ["c1", "c2"])),
    ([None, "cancelled"], ("unknown", [])),
])
def test_goes_by_the_last_real_answer(answers, expected):
    commits = [f"c{i}" for i in range(len(answers))]
    checks = {sha: [("Mac", said)] for sha, said in zip(commits, answers)}
    assert well.verdicts(commits, checks) == {"Mac": expected}


def test_a_check_that_was_only_skipped_was_not_needed():
    assert well.verdicts(["c0"], {"c0": [("App", "skipped")]}) == {}


def github(jobs):
    def gh(path, pick):
        if "/jobs" in path:
            return [{"name": "Mac", "conclusion": jobs[int(path.split("/runs/")[1].split("/")[0])]}]
        return [{"id": i, "sha": f"{i}" * 40, "title": f"change {i}"} for i in range(len(jobs))]
    return gh


@pytest.mark.parametrize("jobs, code, says", [
    (["success"], 0, "main is well"),
    (["cancelled", "failure", "success"], 1, "11111111 change 1"),
    ([None], 2, "Cannot tell"),
    ([], 2, "Cannot tell"),
])
def test_the_exit_code_says_whether_to_merge(monkeypatch, capsys, jobs, code, says):
    monkeypatch.setattr(well, "gh", github(jobs))
    monkeypatch.setattr("sys.argv", ["main_is_well.py"])
    assert well.main() == code
    assert says in capsys.readouterr().out


def test_no_answer_from_github_is_not_a_yes(monkeypatch, capsys):
    def gh(path, pick):
        raise subprocess.CalledProcessError(1, "gh", stderr="HTTP 500")
    monkeypatch.setattr(well, "gh", gh)
    monkeypatch.setattr("sys.argv", ["main_is_well.py"])
    assert well.main() == 2
    assert "HTTP 500" in capsys.readouterr().out


def test_a_check_without_an_answer_is_named_and_does_not_stop_everything(monkeypatch, capsys):
    def gh(path, pick):
        if "/jobs" in path:
            return [{"name": "Linux", "conclusion": "success"}, {"name": "App", "conclusion": "cancelled"}]
        return [{"id": 1, "sha": "a" * 40, "title": "a change"}]
    monkeypatch.setattr(well, "gh", gh)
    monkeypatch.setattr("sys.argv", ["main_is_well.py"])
    assert well.main() == 0
    assert "merges from: App" in capsys.readouterr().out
