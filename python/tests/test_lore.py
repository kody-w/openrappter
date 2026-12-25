"""The lore: every change on main, exactly as git has it (scripts/lineage.py)."""
import importlib.util
import json
import re
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "lineage.py"


class Rapp:
    """Stands in for the RAPP/1 reference, which CI fetches for the real frames only."""
    mint_rappid = staticmethod(lambda owner, name: f"{owner}/{name}")

    @staticmethod
    def build_frame(kind, stream, seq, utc, payload, prev):
        return {"kind": kind, "stream_id": stream, "seq": seq, "utc": utc, "payload": payload, "payload_hash": str(seq), "prev": prev}

    verify_frame = staticmethod(lambda frame, head, stream: (True, "", ""))


@pytest.fixture
def told(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location("lineage", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    monkeypatch.setattr(mod, "rapp", Rapp)
    monkeypatch.setattr(mod, "OUT", tmp_path / "docs" / "lineages")
    mod.OUT.mkdir(parents=True)

    def git(*args):
        subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.autocrlf=false", *args], cwd=tmp_path, check=True, capture_output=True)

    def merge(what, **files):
        for name, text in files.items():
            path = tmp_path / name.replace("__", "/").replace("_md", ".md").replace("_json", ".json")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(text.encode())
        git("add", "-A", "--", ".", ":!docs")
        git("commit", "-q", "-m", what)
        git("update-ref", "refs/remotes/origin/main", "HEAD")

    git("init", "-q")
    merge("Start (#1)", typescript__package_json='{"version": "1.0.0"}', changes__README_md="- not a change\n")
    mod.lore()
    return mod, merge


def test_it_begins_now_and_then_tells_each_change_once(told):
    mod, merge = told
    assert mod.frames("lore")[0]["payload"]["changes"] == []
    merge("One (#2)", a="1\n2\n", changes__one_md="### Added\n\n- **One** is there.\n")
    merge("Two, without a number", a="1\n")
    mod.lore()
    merge("Three (#4)", changes__one_md="### Added\n\n- **One** is there.\n- And more,\n  over two lines.\n", typescript__package_json='{"version": "1.1.0"}')
    mod.lore()
    mod.lore()  # Nothing new: no frame.
    start, first, second = [f["payload"] for f in mod.frames("lore")]
    assert [(c["what"], c["pull"], c["files"], c["added"], c["removed"], c["says"]) for c in first["changes"]] == [
        ("One (#2)", 2, 2, 5, 0, ["**One** is there."]), ("Two, without a number", None, 1, 0, 1, [])]
    assert [c["says"] for c in second["changes"]] == [["And more, over two lines."]]
    assert (start["tip"], first["tip"]) == (first["began"], second["began"])
    assert second["version"] == "1.1.0"
    assert second["so_far"] == {"since": start["tip"], "changes": 3, "added": 8, "removed": 2}
    mod.verify()
    text = mod.read()
    assert text.index("Three (#4)") < text.index("One (#2)") and "3 changes since" in text and "  - And more, over two lines." in text


def test_a_time_in_utc_reads_the_same_with_an_older_and_a_newer_git(told, monkeypatch):
    mod, merge = told
    merge("One (#2)", a="1\n")
    git = mod.git

    def says_utc_as(zone):
        def run(*args):
            out = git(*args)
            return re.sub(r"(?m)^(\w+\t[^\t]*?)(?:Z|[+-]\d\d:\d\d)\t", rf"\g<1>{zone}\t", out) if args[0] == "log" else out
        monkeypatch.setattr(mod, "git", run)

    says_utc_as("+00:00")
    mod.lore()
    assert mod.frames("lore")[1]["payload"]["changes"][0]["when"].endswith("+00:00")
    says_utc_as("Z")
    mod.verify()


@pytest.mark.parametrize("harm", ["left out", "altered", "added", "gap"])
def test_a_lore_that_is_not_what_git_has_fails(told, harm):
    mod, merge = told
    merge("One (#2)", a="1\n")
    merge("Two (#3)", a="2\n")
    mod.lore()
    path = mod.OUT / "lore" / "1.json"
    frame = json.loads(path.read_text(encoding="utf-8"))
    body = frame["payload"]
    if harm == "left out":
        body["changes"].pop()
    elif harm == "altered":
        body["changes"][0]["what"] = "Something else (#2)"
    elif harm == "added":
        body["changes"].append(body["changes"][0])
    else:  # It begins later than the last one ended.
        body["began"] = body["changes"].pop(0)["commit"]
    path.write_text(json.dumps(frame), encoding="utf-8")
    with pytest.raises(SystemExit, match="does not match git"):
        mod.verify()


def test_the_lore_is_no_lineage_to_catch_from(told, tmp_path):
    mod, _ = told
    decision = tmp_path / "decision.json"
    decision.write_text(json.dumps({"shared": [], "caught": []}), encoding="utf-8")
    mod.catch(decision)
    assert mod.frames("genus")[0]["payload"]["from"] == {}
