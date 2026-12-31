import importlib.util
import os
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
    (["failure", "cancelled", "failure", "success"], ("broken", ["c2"])),  # Still broken by the first.
    (["failure", "success", "failure", "success"], ("broken", ["c0"])),
    (["skipped", "failure", "skipped"], ("broken", ["c1", "c2"])),
    ([None, "cancelled"], ("unknown", [])),
    (["cancelled", "skipped"], ("unneeded", [])),
])
def test_goes_by_the_last_real_answer(answers, expected):
    commits = [f"c{i}" for i in range(len(answers))]
    checks = {sha: [("Mac", said)] for sha, said in zip(commits, answers)}
    assert well.verdicts(commits, checks) == {"Mac": expected}


BEGUN = {"Boundary": [None], "Lineage": ["success"]}  # A run that goes on: its matrix is not listed yet.


def github(*merges, nights=()):
    """Each merge, newest first, is {check: [its conclusion in attempt 1, 2, ...]}."""
    def gh(path, pick):
        if "/jobs" in path:
            assert "filter=all" in path  # Without it GitHub hides what an earlier attempt said.
            run = path.split("/runs/")[1].split("/")[0]
            merge = nights[int(run[5:])][1] if run.startswith("night") else merges[int(run)]
            return [{"name": name, "conclusion": said, "attempt": n} for name, tries in merge.items() for n, said in enumerate(tries, 1)]
        if "mac-proof.yml" in path:
            return [{"id": f"night{i}", "sha": f"{at:08}"} for i, (at, _) in enumerate(nights)]
        return [{"id": i, "sha": f"{i:08}", "title": f"change {i}", "status": "in_progress" if merges[i] is BEGUN else "completed"}
                for i in range(len(merges))]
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


CUT = {"Boundary": ["success"], "Mac (${{ matrix.node }})": ["cancelled"]}  # Cancelled before its matrix had names.
FULL = {"Boundary": ["success"], "Mac (22)": ["success"]}


@pytest.mark.parametrize("merges, most, code, says", [
    ([CUT, FULL], 60, 0, "Mac (22): 00000001, 1"),
    ([CUT, {**FULL, "Mac (22)": ["failure"]}, FULL], 60, 1, "Broken: Mac (22)"),
    # Nobody has said yet what all the checks are, so it looks on, and never says well before it knows.
    ([CUT] * 15 + [{**FULL, "Mac (22)": ["failure"]}, FULL], 60, 1, "Broken: Mac (22)"),
    ([CUT] * 15 + [FULL], 60, 0, "Mac (22): 00000015, 15"),
    ([CUT] * 20, 60, 2, "Cannot tell"),
    ([CUT, FULL], 1, 2, "Cannot tell"),
    ([BEGUN] + [CUT] * 14 + [{**FULL, "Mac (22)": ["failure"]}, FULL], 60, 1, "Broken: Mac (22)"),
    ([BEGUN, CUT, FULL], 2, 2, "Cannot tell"),
    ([BEGUN, FULL], 60, 0, "Mac (22): 00000001, 1"),
    ([{**CUT, "Mac (${{ matrix.node }})": ["failure"]}, FULL], 60, 1, "Broken: Mac ("),  # Never looked over.
])
@pytest.mark.parametrize("nights", [[], [(0, {well.ON_A_MAC: ["success"]})]])
def test_a_matrix_cancelled_before_it_had_names_is_no_check_and_hides_none(monkeypatch, capsys, merges, most, code, says, nights):
    monkeypatch.setattr(well, "gh", github(*merges[:most], nights=nights))
    monkeypatch.setattr("sys.argv", ["main_is_well.py", "--most", str(most)])
    assert well.main() == code
    assert says in capsys.readouterr().out


LINUX = {"Linux": ["success"]}


@pytest.mark.parametrize("merges, nights, code, says", [
    # Which merge each night ran on, newest first, and what it said.
    ([LINUX] * 3, [(1, ["success"])], 0, "macos-latest): 00000001, 1"),
    ([LINUX] * 20, [(18, ["success"])], 0, "macos-latest): 00000018, 18"),  # Beyond the first look.
    ([LINUX] * 9, [(2, ["failure"]), (5, ["success"])], 1, "00000004 change 4"),  # Any since the last good night.
    ([LINUX] * 9, [(0, ["success"]), (2, ["failure"])], 0, "main is well"),  # Mended.
    ([LINUX] * 9, [(2, ["success"]), (2, ["failure"])], 0, "main is well"),  # The same commit, tried again.
    ([LINUX] * 9, [(2, [None]), (2, ["failure"])], 1, "Broken"),
    ([LINUX] * 9, [(2, ["failure", "success"])], 0, "main is well"),
    ([LINUX] * 9, [(0, [None]), (3, ["success"])], 0, "main is well"),
    ([LINUX] * 20, [(0, ["cancelled"])], 2, "Cannot tell"),
    ([LINUX, {**LINUX, well.ON_A_MAC: ["success"]}], [], 0, "main is well"),  # From before there were nights.
])
def test_a_red_night_on_a_mac_is_a_broken_main(monkeypatch, capsys, merges, nights, code, says):
    # The rest of the night says nothing about whether to merge.
    nights = [(at, {well.ON_A_MAC: said, "Start the Mac app": ["failure"]}) for at, said in nights]
    monkeypatch.setattr(well, "gh", github(*merges, nights=nights))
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


@pytest.fixture
def repo(tmp_path, monkeypatch):
    """A main with four merges on a server of its own; the third is the one that can be undone. Gives a git and the commits."""
    for name in ("GIT_AUTHOR_NAME", "GIT_COMMITTER_NAME"):
        monkeypatch.setenv(name, "Test")
    for name in ("GIT_AUTHOR_EMAIL", "GIT_COMMITTER_EMAIL"):
        monkeypatch.setenv(name, "test@example.invalid")
    here = tmp_path / "here"
    well.git("init", "--quiet", "--bare", "--initial-branch=main", str(tmp_path / "server"))
    well.git("clone", "--quiet", str(tmp_path / "server"), str(here))
    monkeypatch.chdir(here)
    well.git("switch", "--quiet", "-c", "main")
    commits = []
    for file, text in (("a", "one"), ("b", "one"), ("bad", "x"), ("a", "two")):
        (here / file).write_text(text)
        well.git("add", ".")
        well.git("commit", "--quiet", "-m", f"{file} {text}")
        commits.insert(0, well.git("rev-parse", "HEAD"))
    well.git("push", "--quiet", "origin", "main")
    return commits  # Newest first.


def opened(monkeypatch, repo, answers, before=(), works=True):
    """Run --undo with these answers of one check, newest first. Gives the exit code and what was asked of GitHub."""
    asked, real = [], subprocess.run

    def run(args, **kwargs):
        if args[0] == "gh":
            asked.append(args)
            if not works:
                raise subprocess.CalledProcessError(1, args, stderr="HTTP 502")
            return subprocess.CompletedProcess(args, 0, "https://example.invalid/pull/1\n", "")
        return real(args, **kwargs)

    def gh(path, pick):
        if "/jobs" in path:
            return [{"name": "Mac", "conclusion": answers[int(path.split("/runs/")[1].split("/")[0])], "attempt": 1}]
        if "/pulls?" in path:
            assert "state=all&head=o:undo/" in path
            return list(before)
        if "mac-proof.yml" in path:
            return []
        return [{"id": i, "sha": sha, "title": f"change {i}", "status": "completed"} for i, sha in enumerate(repo)]
    monkeypatch.setattr(well.subprocess, "run", run)
    monkeypatch.setattr(well, "gh", gh)
    monkeypatch.setattr("sys.argv", ["main_is_well.py", "--repo", "o/r", "--undo"])
    return well.main(), asked


def test_offers_the_undo_of_the_one_merge_that_did_it(monkeypatch, capsys, repo):
    code, asked = opened(monkeypatch, repo, [None, "failure", "success", "success"])
    branch = f"undo/{repo[1][:8]}"
    assert code == 1  # Main stays broken until the undo is merged.
    assert "The undo is offered: https://example.invalid/pull/1" in capsys.readouterr().out
    assert len(asked) == 1 and f"head={branch}" in asked[0] and "title=Undo: change 1" in asked[0]
    assert well.git("diff", "--name-status", "origin/main", f"origin/{branch}") == "D\tbad"
    assert well.git("rev-parse", "origin/main") == repo[0]
    assert len(well.git("worktree", "list").splitlines()) == 1
    # Asked again, it is not offered twice, also when it was closed.
    code, asked = opened(monkeypatch, repo, [None, "failure", "success", "success"], before=["https://example.invalid/pull/1"])
    assert (code, asked) == (1, [])
    assert "offered before: https://example.invalid/pull/1" in capsys.readouterr().out


def test_an_undo_that_github_did_not_open_is_opened_the_next_time(monkeypatch, capsys, repo):
    opened(monkeypatch, repo, [None, "failure", "success", "success"], works=False)
    assert "HTTP 502" in capsys.readouterr().out
    _, asked = opened(monkeypatch, repo, [None, "failure", "success", "success"])
    assert len(asked) == 1
    assert "The undo is offered" in capsys.readouterr().out


@pytest.mark.parametrize("depth", [1, 2, 3])
def test_a_shallow_clone_never_undoes_more_than_the_one_merge(monkeypatch, capsys, repo, tmp_path, depth):
    shallow = tmp_path / "shallow"
    well.git("push", "--quiet", "origin", f"{repo[0]}:refs/heads/other")
    well.git("clone", "--quiet", f"--depth={depth}", "--branch=other", f"file://{tmp_path / 'server'}", str(shallow))
    monkeypatch.chdir(shallow)
    opened(monkeypatch, repo, [None, "failure", "success", "success"])
    assert "The undo is offered" in capsys.readouterr().out
    well.git("fetch", "--quiet", "origin", f"undo/{repo[1][:8]}")
    assert well.git("diff", "--name-status", "origin/main", "FETCH_HEAD") == "D\tbad"


def test_two_commits_that_came_in_together_are_not_undone_by_half(monkeypatch, capsys, repo):
    # CI ran once for the second and third commit, on the newer of the two.
    _, asked = opened(monkeypatch, [repo[0], repo[1], repo[3]], [None, "failure", "success"])
    assert asked == [] and "more than this commit came in" in capsys.readouterr().out
    assert not well.git("ls-remote", "--heads", "origin", "undo/*")


def test_what_was_taken_out_by_hand_needs_no_mend(monkeypatch, capsys, repo):
    well.git("rm", "--quiet", "bad")
    well.git("commit", "--quiet", "-m", "out with it")
    well.git("push", "--quiet", "origin", "main")
    opened(monkeypatch, repo, [None, "failure", "success", "success"])
    assert "gone from main already" in capsys.readouterr().out


def test_says_the_real_reason_when_git_cannot_write_it(monkeypatch, capsys, repo):
    for name in ("GIT_AUTHOR_NAME", "GIT_COMMITTER_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_EMAIL"):
        monkeypatch.delenv(name)
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", os.devnull)
    monkeypatch.setenv("GIT_CONFIG_SYSTEM", os.devnull)
    well.git("config", "user.useConfigOnly", "true")
    opened(monkeypatch, repo, [None, "failure", "success", "success"])
    out = capsys.readouterr().out
    assert "No undo offered" in out and "later changes" not in out and "mail" in out


@pytest.mark.parametrize("answers, says", [
    (["failure", None, "success", "success"], "more than one merge"),
    (["failure", "failure", "success", "success"], "undo is offered"),
    ([None, None, None, "failure"], "more than one merge"),  # The oldest one seen: an older one may have done it.
    ([None, None, "failure", "success"], "undo is offered"),
    ([None, None, None, "success"], "main is well"),
])
def test_guesses_no_merge(monkeypatch, capsys, repo, answers, says):
    _, asked = opened(monkeypatch, repo, answers)
    assert says in capsys.readouterr().out
    assert len(asked) == (says == "undo is offered")


def test_an_undo_that_does_not_fit_is_left_to_somebody(monkeypatch, capsys, repo):
    Path("bad").write_text("y")
    well.git("commit", "--quiet", "-am", "builds on it")
    well.git("push", "--quiet", "origin", "main")
    code, asked = opened(monkeypatch, repo, [None, "failure", "success", "success"])
    assert (code, asked) == (1, [])
    assert "needs a mend" in capsys.readouterr().out
    assert not well.git("ls-remote", "--heads", "origin", "undo/*")
    assert len(well.git("worktree", "list").splitlines()) == 1


def test_an_undo_that_is_in_already_is_waited_for(monkeypatch, capsys, repo):
    well.git("revert", "--no-edit", repo[1])
    well.git("push", "--quiet", "origin", "main")
    code, asked = opened(monkeypatch, repo, [None, "failure", "success", "success"])
    assert (code, asked) == (1, [])
    assert "undone on main already" in capsys.readouterr().out
