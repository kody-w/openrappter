#!/usr/bin/env python3
"""Gather the files in changes/ for the changelog (changes/README.md)."""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORDER = ("Added", "Changed", "Fixed")


def gather(folder):
    """What the files say, by heading. A file this cannot place is an error, not something to leave out."""
    found = {name: [] for name in ORDER}
    files = sorted(p for p in folder.glob("*.md") if p.name != "README.md")
    for path in files:
        heading = None
        for line in path.read_text(encoding="utf-8").strip().split("\n"):
            match = re.fullmatch(r"### (\w+)\s*", line)
            if match:
                heading = match[1]
                if heading not in found:
                    raise SystemExit(f"{path.name}: use one of {', '.join(ORDER)}, not {heading}")
            elif line.strip():
                if heading is None:
                    raise SystemExit(f"{path.name}: begins without a heading such as ### Fixed")
                found[heading].append(line)
    return found, files


def take_in(changelog, found):
    """Each line at the top of its heading under [Unreleased]; a heading that is not there yet is made."""
    start = changelog.index("## [Unreleased]") + len("## [Unreleased]")
    following = re.search(r"^## ", changelog[start:], re.M)
    end = start + following.start() if following else len(changelog)
    part = changelog[start:end]
    for name in reversed(ORDER):
        if not found[name]:
            continue
        text = "\n".join(found[name]) + "\n"
        head = f"### {name}\n\n"
        part = part.replace(head, head + text, 1) if head in part else f"\n\n{head}{text}" + part
    return changelog[:start] + part + changelog[end:]


def notes(changelog, version):
    """What the release page says: the words above the first heading of that version, or all of it when there are none."""
    found = re.search(rf"^## \[{re.escape(version)}\][^\n]*\n(.*?)(?=^## |\Z)", changelog, re.M | re.S)
    if not found or not found[1].strip():
        raise SystemExit(f"CHANGELOG.md says nothing about {version}")
    return re.split(r"^### ", found[1], maxsplit=1, flags=re.M)[0].strip() or found[1].strip()


def main():
    if sys.argv[1:2] == ["--notes"]:
        print(notes((ROOT / "CHANGELOG.md").read_text(encoding="utf-8"), sys.argv[2]))
        return
    found, files = gather(ROOT / "changes")
    if "--take-in" not in sys.argv[1:]:
        print("\n\n".join(f"### {name}\n\n" + "\n".join(lines) for name, lines in found.items() if lines) or "No changes.")
        return
    changelog = ROOT / "CHANGELOG.md"
    changelog.write_text(take_in(changelog.read_text(encoding="utf-8"), found), encoding="utf-8")
    for path in files:
        path.unlink()


if __name__ == "__main__":
    main()
