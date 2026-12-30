import json

from openrappter.agents.shell_agent import ShellAgent


def shell(**kwargs):
    return json.loads(ShellAgent().perform(**kwargs))


def test_reads_a_long_file_page_by_page(tmp_path):
    lines, file, got, offset = [f"line {n}" for n in range(1, 5001)], tmp_path / "long.txt", [], 1
    file.write_text("\n".join(lines))
    while offset:
        page = shell(action="read", path=str(file), offset=offset)
        got += page["content"].split("\n")
        offset = page.get("next_offset")
    assert got == lines
    assert shell(action="read", path=str(file), offset=10, limit=2)["content"] == "line 10\nline 11"


def test_changes_exactly_the_text_that_is_named(tmp_path):
    file = tmp_path / "a.txt"
    file.write_bytes(b"one\r\ntwo\r\none\r\n")
    assert "2 times" in shell(action="edit", path=str(file), old_text="one", new_text="x")["message"]
    assert "does not stand" in shell(action="edit", path=str(file), old_text="three", new_text="x")["message"]
    assert shell(action="edit", path=str(file), old_text="one\ntwo", new_text="a\nb")["status"] == "success"
    assert file.read_bytes() == b"a\r\nb\r\none\r\n"


def test_does_not_edit_what_may_not_be_written(tmp_path):
    file = tmp_path / ".git" / "config"
    file.parent.mkdir()
    file.write_text("safe")
    assert shell(action="edit", path=str(file), old_text="safe", new_text="x")["blocked"] is True
    assert file.read_text() == "safe"


def test_finds_words_in_files_and_names(tmp_path):
    (tmp_path / "node_modules").mkdir()
    (tmp_path / "node_modules" / "x.js").write_text("needle")
    (tmp_path / "app.ts").write_text("a\n  const needle = 1;\n")
    assert shell(action="search", path=str(tmp_path), pattern="NEEDLE")["output"] == "app.ts:2: const needle = 1;"
    assert shell(action="search", path=str(tmp_path), pattern="APP", names=True)["output"] == "app.ts"
