#!/usr/bin/env python3
"""Work on main without touching it: a piece of work is a room, a folder of plain files that is laid over main and taken off again.

  rooms/NAME/room.json    who works here, what was asked, what it brings closer, and which version of each file it began from
  rooms/NAME/files/...    only the files it changes or adds, whole, where they would lie

  python3 scripts/workroom.py open NAME --who WHO --asked "the words" --serves "what it brings closer"
  python3 scripts/workroom.py load FOLDER NAME [NAME ...]   main as it is now with these rooms over it, in a folder of its own
  python3 scripts/workroom.py save FOLDER                   what you changed in FOLDER goes into the room
  python3 scripts/workroom.py unload FOLDER                 the rooms come off; FOLDER is main again, byte for byte
  python3 scripts/workroom.py clash [NAME ...]              which rooms can't lie over main together, and in which file
  python3 scripts/workroom.py list

Loading runs nothing. A file that main changed since is merged by git, three ways; where that can't be done it says so, and nothing is
loaded. What isn't saved is never thrown away. Python and git, nothing else. How it goes: docs/workrooms.md"""

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path, PurePosixPath

NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,59}\Z")
MARK = "workroom.json"  # In git's own folder for FOLDER: which rooms lie over it, and how it looked then.


class No(Exception):
    """It can't be done, and nothing was changed."""


def git(at, *args, ok=True, put=None, env=None):
    run = subprocess.run(["git", "-C", str(at), *args], input=put, capture_output=True, env={**os.environ, **(env or {})})
    if run.returncode and ok:
        raise No(f"git {args[0]}: {run.stderr.decode(errors='replace').strip()[-400:]}")
    return None if run.returncode else run.stdout


def line(at, *args, **how):
    out = git(at, *args, **how)
    return None if out is None else out.decode(errors="replace").strip()


def safe(path):
    """A room can come from a stranger. Its files lie where a file of the project can lie, and nowhere else."""
    parts = PurePosixPath(path).parts
    if not parts or path.startswith("/") or "\\" in path or ":" in path or str(PurePosixPath(path)) != path or parts[0].lower() == "rooms" \
            or any(p == ".." or p.lower().rstrip(". ") == ".git" or p.lower().startswith("git~") for p in parts):
        raise No(f"A room can't hold a file at {path!r}")
    return path


def room(top, name):
    if not NAME.match(name):
        raise No(f"{name!r} is no name for a room: small letters, digits and -")
    at = top / "rooms" / name
    try:
        said = json.loads((at / "room.json").read_text(encoding="utf-8"))
        began, gone = dict(said["began"]), list(said["gone"])
    except FileNotFoundError:
        raise No(f"There is no room {name}") from None
    except (ValueError, KeyError, TypeError):
        raise No(f"The room.json of {name} can't be read") from None
    here = {}
    for f in sorted((at / "files").rglob("*")):
        if f.is_symlink():
            raise No(f"{name} holds a link: {f.name}")
        if f.is_file():
            here[safe(f.relative_to(at / "files").as_posix())] = f
    for path in [*began, *gone]:
        safe(path)
    return said, here, began, gone


def tree(folder, scratch):
    """The fingerprint of all that lies in the folder now, but for what git ignores. Its own index stays as it is."""
    env = {"GIT_INDEX_FILE": str(Path(scratch) / "index")}
    git(folder, "read-tree", "HEAD", env=env)
    git(folder, "add", "-A", env=env)
    return line(folder, "write-tree", env=env)


def entry(at, rev, path):
    """(mode, blob) of a file in a commit or tree, or None."""
    row = line(at, "ls-tree", rev, "--", path)
    return (row.split()[0], row.split()[2]) if row else None


def over(top, names, base):
    """{path: (mode, bytes) or None} for main with the rooms over it, and [(room, the other, path)] that don't go together."""
    now, by, clash = {}, {}, []
    for name in names:
        _, here, began, gone = room(top, name)
        for path in [*here, *(p for p in gone if p not in here)]:
            on_main = entry(top, base, path)
            if path in now:
                there = now[path]
            else:
                there = on_main and (on_main[0], git(top, "cat-file", "blob", on_main[1]))
            old = git(top, "cat-file", "blob", began[path], ok=False) if began.get(path) else None
            if began.get(path) and old is None:
                raise No(f"{name} began from a version of {path} that this copy of the repository doesn't have")
            if path in gone and path not in here:
                mine = None
            else:
                mine = ("100755" if here[path].stat().st_mode & 0o111 else there[0] if there else "100644", here[path].read_bytes())
            theirs = there and there[1]
            if theirs == old or theirs == (mine and mine[1]):
                now[path] = mine
            elif there is None or mine is None or old is None:
                clash.append((name, by.get(path, "main"), path))
                continue
            else:
                with tempfile.TemporaryDirectory() as t:
                    sides = [Path(t) / side for side in ("theirs", "old", "mine")]
                    for f, body in zip(sides, (theirs, old, mine[1])):
                        f.write_bytes(body)
                    merged = subprocess.run(["git", "merge-file", "-p", *map(str, sides)], capture_output=True)
                if merged.returncode:
                    clash.append((name, by.get(path, "main"), path))
                    continue
                now[path] = (mine[0], merged.stdout)
            by[path] = name
    return now, clash


def mark(folder):
    where = line(folder, "rev-parse", "--absolute-git-dir", ok=False) if folder.is_dir() else None
    f = Path(where) / MARK if where else None
    # Only a folder that load made. In any other one, the project itself above all, nothing is ever taken off.
    if not f or not f.is_file() or Path(line(folder, "rev-parse", "--show-toplevel")).resolve() != folder.resolve():
        raise No(f"{folder} wasn't made by load")
    return f, json.loads(f.read_text(encoding="utf-8"))


def unsaved(folder, was):
    with tempfile.TemporaryDirectory() as t:
        now = tree(folder, t)
    return [] if now == was["tree"] else line(folder, "diff", "--name-only", "--no-renames", was["tree"], now).splitlines()


def take_off(folder):
    f, was = mark(folder)
    left = unsaved(folder, was)
    if left:
        raise No("Not saved yet, so nothing was taken off: " + ", ".join(left[:8]) + (" ..." if len(left) > 8 else ""))
    git(folder, "reset", "-q", "--hard")
    git(folder, "clean", "-fdq")
    with tempfile.TemporaryDirectory() as t:
        if tree(folder, t) != line(folder, "rev-parse", "HEAD^{tree}"):
            raise No(f"{folder} is not what main was. Look at it with git status")
    return f, was


def load(top, folder, names, base):
    if len(set(names)) != len(names):
        raise No("One room lies over main once")
    now, clash = over(top, names, base)
    if clash:
        raise No("\n".join(f"{a} and {b} both change {path}" for a, b, path in clash) + "\nNothing was loaded.")
    if folder.exists():
        f, _ = take_off(folder)  # Used again, so what it installed for itself stays.
        git(folder, "checkout", "-q", "--detach", base)
    else:
        git(top, "worktree", "add", "-q", "--detach", str(folder), base)
        f = Path(line(folder, "rev-parse", "--absolute-git-dir")) / MARK
    for path, is_now in now.items():
        at = folder / path
        if is_now is None:
            at.unlink()
            continue
        if any(p.is_symlink() for p in [at, *at.parents] if folder in p.parents):
            raise No(f"{path} would go through a link")
        at.parent.mkdir(parents=True, exist_ok=True)
        at.write_bytes(is_now[1])
        at.chmod(0o755 if is_now[0] == "100755" else 0o644)
    with tempfile.TemporaryDirectory() as t:
        f.write_text(json.dumps({"rooms": names, "base": line(top, "rev-parse", base), "tree": tree(folder, t)}), encoding="utf-8")


def save(top, folder):
    """The room becomes what FOLDER is beyond main. It then begins from the main that it was loaded over."""
    f, was = mark(folder)
    if len(was["rooms"]) != 1:
        raise No("Several rooms lie here, so it isn't clear whose work this is. Load your own alone, and save there.")
    name = was["rooms"][0]
    said = room(top, name)[0]
    with tempfile.TemporaryDirectory() as t:
        now = tree(folder, t)
    rows = git(folder, "diff-tree", "-r", "-z", "--no-renames", was["base"], now).decode().split("\0")[:-1]
    files, began, gone = {}, {}, []
    for about, path in zip(rows[::2], rows[1::2]):
        _, mode, old, new, kind = about.lstrip(":").split()
        safe(path)
        if kind != "D" and mode not in ("100644", "100755"):
            raise No(f"{path} is a link or a repository of its own; a room holds plain files")
        began[path] = None if kind == "A" else old
        if kind == "D":
            gone.append(path)
        else:
            files[path] = (mode, git(folder, "cat-file", "blob", new))
    at = top / "rooms" / name / "files"
    for old in sorted(at.rglob("*"), reverse=True):  # Only what this room had; what goes is still in git and in FOLDER.
        old.rmdir() if old.is_dir() and not old.is_symlink() else old.unlink()
    for path, (mode, body) in files.items():
        to = at / path
        to.parent.mkdir(parents=True, exist_ok=True)
        to.write_bytes(body)
        to.chmod(0o755 if mode == "100755" else 0o644)
    write(top, name, {**said, "began": began, "gone": gone})
    f.write_text(json.dumps({**was, "tree": now}), encoding="utf-8")
    return name, len(began)


def write(top, name, said):
    at = top / "rooms" / name / "room.json"
    at.parent.mkdir(parents=True, exist_ok=True)
    at.write_text(json.dumps(said, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


def rooms(top):
    return sorted(f.parent.name for f in (top / "rooms").glob("*/room.json"))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", default="origin/main", help="what the rooms are laid over (default: origin/main as last fetched)")
    does = parser.add_subparsers(dest="do", required=True)
    p = does.add_parser("open")
    p.add_argument("name")
    for word in ("--who", "--asked", "--serves"):
        p.add_argument(word, required=True)
    p = does.add_parser("load")
    p.add_argument("folder", type=Path)
    p.add_argument("names", nargs="+")
    for word in ("save", "unload"):
        does.add_parser(word).add_argument("folder", type=Path)
    does.add_parser("clash").add_argument("names", nargs="*")
    does.add_parser("list")
    a = parser.parse_args(argv)
    try:
        top = Path(line(".", "rev-parse", "--show-toplevel"))
        if a.do == "open":
            if not NAME.match(a.name):
                raise No(f"{a.name!r} is no name for a room: small letters, digits and -")
            if (top / "rooms" / a.name).exists():
                raise No(f"There is a room {a.name} already")
            if not (a.who.strip() and a.asked.strip() and a.serves.strip()):
                raise No("Say who works here, what was asked and what it brings closer")
            write(top, a.name, {"name": a.name, "who": a.who, "asked": a.asked, "serves": a.serves, "began": {}, "gone": []})
            print(f"rooms/{a.name} is open. Next: python3 scripts/workroom.py load ../{a.name} {a.name}")
        elif a.do == "load":
            load(top, a.folder.resolve(), a.names, a.base)
            print(f"{', '.join(a.names)} over {line(top, 'rev-parse', '--short', a.base)} in {a.folder}")
        elif a.do == "save":
            name, count = save(top, a.folder.resolve())
            print(f"rooms/{name} holds {count} file(s) now. Commit that folder, and nothing else with it.")
        elif a.do == "unload":
            _, was = take_off(a.folder.resolve())
            f, _ = mark(a.folder.resolve())
            f.write_text(json.dumps({**was, "rooms": [], "tree": line(a.folder, "rev-parse", "HEAD^{tree}")}), encoding="utf-8")
            print(f"{', '.join(was['rooms']) or 'Nothing'} came off. {a.folder} is main again, byte for byte.")
        elif a.do == "clash":
            names, found = a.names or rooms(top), []
            for i, name in enumerate(names):
                alone = over(top, [name], a.base)[1]
                found += alone
                for other in names[:i]:
                    found += [hit for hit in over(top, [other, name], a.base)[1] if hit[1] == other]
            for one, other, path in found:
                print(f"{one} and {other} both change {path}")
            print(f"{len(names)} room(s), {len(found)} place(s) where two don't go together")
            return 1 if found else 0
        else:
            for name in rooms(top):
                said, here, _, gone = room(top, name)
                print(f"{name}: {said.get('asked', '')} ({said.get('who', '')}; {len(here) + len(gone)} files; for: {said.get('serves', '')})")
    except No as why:
        print(why, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
