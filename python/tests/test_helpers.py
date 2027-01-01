"""Several helpers at the same time, with a stand-in for raptr."""
import json
import os
import sys
import time
import types
from pathlib import Path

import pytest

AGENT = Path(__file__).resolve().parents[2] / "organs/helpers/helpers_agent.py"
STAND_IN = """#!%s
import json, os, sys, time
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "asked"), "a").write(json.dumps([os.getcwd()] + sys.argv[1:]) + "\\n")
q = sys.stdin.read()
if "slow" in q: time.sleep(30)
if "broken" in q: print("no sign-in", file=sys.stderr); sys.exit(1)
time.sleep(0.5)
print(json.dumps({"status": "success", "answer": "about " + q}))
""" % sys.executable


class Basic:
    def __init__(self, name, metadata):
        self.name, self.metadata = name, metadata


@pytest.fixture
def helpers(tmp_path, monkeypatch):
    if os.name == "nt":
        pytest.skip("the stand-in is a script with #!")
    base = types.ModuleType("basic_agent")
    base.BasicAgent = Basic
    for name, module in (("agents", types.ModuleType("agents")), ("agents.basic_agent", base), ("basic_agent", base)):
        monkeypatch.setitem(sys.modules, name, module)
    space = {"__name__": "helpers_agent"}
    exec(compile(AGENT.read_text(encoding="utf-8"), str(AGENT), "exec"), space)
    program = tmp_path / "raptr"
    program.write_text(STAND_IN)
    program.chmod(0o755)
    (tmp_path / "project").mkdir()
    monkeypatch.setenv("OPENRAPPTER_RAPTR", str(program))
    monkeypatch.setenv("OPENRAPPTER_FOLDER", str(tmp_path / "project"))
    monkeypatch.setenv("OPENRAPPTER_THINKER", "claude:opus")
    return space, tmp_path


def ask(space, *questions):
    return json.loads(space["HelpersAgent"]().perform(questions=list(questions)))


def test_they_look_at_the_same_time_and_each_answer_stands_by_its_question(helpers):
    space, home = helpers
    began = time.monotonic()
    said = ask(space, "one", "connect", "three \ud800", "broken four")
    assert time.monotonic() - began < 1.9  # One after the other it would be two seconds and more.
    assert said["status"] == "success" and said["message"] == "3 of 4 helpers answered."
    assert [a["answer"] for a in said["answers"]] == ["about one", "about connect", "about three ?", "no sign-in"]
    asked = [json.loads(line) for line in (home / "asked").read_text().splitlines()]
    assert len(asked) == 4
    for folder, *args in asked:
        assert os.path.realpath(folder) == os.path.realpath(home / "project")
        assert args == ["-p", "--look", "--json", "-m", "claude:opus"]  # Never one that could change something, and no word of a question among them.


def test_one_that_takes_too_long_is_stopped_and_the_others_still_count(helpers):
    space, _ = helpers
    space["LONGEST"] = 2
    said = ask(space, "slow", "quick")
    assert [a["status"] for a in said["answers"]] == ["error", "success"]
    assert "too long" in said["answers"][0]["answer"]


def test_nothing_starts_where_it_should_not(helpers, monkeypatch):
    space, home = helpers
    assert ask(space)["status"] == "error"
    assert "At most 8" in ask(space, *["q"] * 9)["message"]
    monkeypatch.delenv("OPENRAPPTER_FOLDER")
    assert "terminal" in ask(space, "one")["message"]
    assert not (home / "asked").exists()
