import importlib.util
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "main_is_well.py"
spec = importlib.util.spec_from_file_location("main_is_well", SCRIPT)
well = importlib.util.module_from_spec(spec)
spec.loader.exec_module(well)


@pytest.mark.parametrize("answers, expected", [
    (["success"], ("well", ["c0"])),
    ([None, "cancelled", "success"], ("well", ["c2"])),
    (["success", "failure"], ("well", ["c0"])),  # Mended since.
    (["failure", "success"], ("broken", ["c0"])),
    ([None, "failure", "success"], ("broken", ["c1"])),
    (["cancelled", "timed_out", "cancelled", None, "success"], ("broken", ["c1", "c2", "c3"])),
    (["skipped", "failure", "skipped"], ("broken", ["c1", "c2"])),
    ([None, "cancelled"], ("unknown", [])),
    (["cancelled", "skipped"], ("unneeded", [])),
])
def test_goes_by_the_last_real_answer(answers, expected):
    commits = [f"c{i}" for i in range(len(answers))]
    checks = {sha: [("Mac", said)] for sha, said in zip(commits, answers)}
    assert well.verdicts(commits, checks) == {"Mac": expected}


def github(*merges):
    """Each merge, newest first, is {check: [its conclusion in attempt 1, 2, ...]}."""
    def gh(path, pick):
        if "/jobs" in path:
            assert "filter=all" in path  # Without it GitHub hides what an earlier attempt said.
            merge = merges[int(path.split("/runs/")[1].split("/")[0])]
            return [{"name": name, "conclusion": said, "attempt": n} for name, tries in merge.items() for n, said in enumerate(tries, 1)]
        return [{"id": i, "sha": f"{i:08}", "title": f"change {i}"} for i in range(len(merges))]
    return gh


GOOD = {"Linux": ["success"], "Mac": ["success"]}


@pytest.mark.parametrize("merges, code, says", [
    ([GOOD], 0, "Mac: 00000000, 0"),
    ([{"Linux": ["success"], "Mac": [None]}, GOOD], 0, "Mac: 00000001, 1"),
    ([{"Mac": ["cancelled"]}, {"Mac": ["failure"]}, GOOD], 1, "00000001 change 1"),
    ([{"Mac": ["failure", None]}, GOOD], 1, "Broken: Mac"),  # Being run again.
    ([{"Mac": ["failure", "cancelled"]}, GOOD], 1, "Broken: Mac"),
    ([{"Mac": ["failure", "success"]}, GOOD], 0, "main is well"),
    ([*[{"Linux": ["success"], "Mac": ["cancelled"]}] * 20, {"Mac": ["failure"]}, GOOD], 1, "00000020 change 20"),
    # Any merge since it was last good may have done it, also those beyond the first look.
    ([*[{"Mac": ["cancelled"]}] * 14, {"Mac": ["failure"]}, *[{"Mac": ["cancelled"]}] * 5, GOOD], 1, "00000019 change 19"),
    ([*[{"Linux": ["success"], "Mac": ["cancelled"]}] * 20], 2, "20 merges from Mac"),
    ([{**GOOD, "App": ["cancelled"]}, {**GOOD, "App": ["skipped"]}], 0, "last 2 merges: App"),
    ([GOOD] * 20 + [{"Old name": ["failure"]}], 0, "main is well"),
    ([{"Mac": [None]}], 2, "Cannot tell"),
    ([], 2, "Cannot tell"),
])
def test_the_exit_code_says_whether_to_merge(monkeypatch, capsys, merges, code, says):
    monkeypatch.setattr(well, "gh", github(*merges))
    monkeypatch.setattr("sys.argv", ["main_is_well.py"])
    assert well.main() == code
    assert says in capsys.readouterr().out


@pytest.mark.parametrize("error", [subprocess.CalledProcessError(1, "gh", stderr="HTTP 500"), subprocess.TimeoutExpired("gh", 60)])
def test_no_answer_from_github_is_not_a_yes(monkeypatch, capsys, error):
    def gh(path, pick):
        raise error
    monkeypatch.setattr(well, "gh", gh)
    monkeypatch.setattr("sys.argv", ["main_is_well.py"])
    assert well.main() == 2
    assert "Cannot tell" in capsys.readouterr().out
