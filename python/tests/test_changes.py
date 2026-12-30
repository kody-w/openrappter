import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("changes", ROOT / "scripts" / "changes.py")
changes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(changes)


def test_every_change_here_can_be_taken_in():
    found, _ = changes.gather(ROOT / "changes")
    before = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    after = changes.take_in(before, found)
    added = [line for lines in found.values() for line in lines]
    assert all(after.count(line) == before.count(line) + 1 for line in added)
    for line in added:
        after = after.replace(line + "\n", "", 1)
    assert set(before.split("\n")) <= set(after.split("\n")) | set(added)


def test_places_lines_and_makes_a_heading(tmp_path):
    (tmp_path / "README.md").write_text("not a change", encoding="utf-8")
    (tmp_path / "b.md").write_text("### Fixed\n\n- b\n", encoding="utf-8")
    (tmp_path / "a.md").write_text("### Added\n\n- a\n\n### Fixed\n\n- a2\n  more\n", encoding="utf-8")
    found, files = changes.gather(tmp_path)
    assert [f.name for f in files] == ["a.md", "b.md"]
    out = changes.take_in("# C\n\n## [Unreleased]\n\n### Fixed\n\n- old\n\n## 1.0\n\n### Fixed\n\n- older\n", found)
    unreleased, old = out.split("## 1.0")
    assert unreleased.index("- a\n") < unreleased.index("### Fixed") < unreleased.index("- a2\n  more\n- b\n- old")
    assert old == "\n\n### Fixed\n\n- older\n"


@pytest.mark.parametrize("text", ["- no heading\n", "### Broken\n\n- x\n"])
def test_leaves_nothing_out_silently(tmp_path, text):
    (tmp_path / "x.md").write_text(text, encoding="utf-8")
    with pytest.raises(SystemExit):
        changes.gather(tmp_path)


def test_the_release_page_says_the_words_above_the_first_heading():
    log = "# C\n\n## [Unreleased]\n\n## [3.10.0] - 2027-01-01\n\nNew words.\n\n### Added\n\n- a\n\n## [3.1.0] - 2026-01-01\n\n### Fixed\n\n- b\n"
    assert changes.notes(log, "3.10.0") == "New words."
    assert changes.notes(log, "3.1.0") == "### Fixed\n\n- b"
    for version in ("3.10", "9.9.9"):
        with pytest.raises(SystemExit):
            changes.notes(log, version)
