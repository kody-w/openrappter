#!/usr/bin/env python3
"""Work on main without touching it: a piece of work is a room, a folder of plain files that is laid over main and taken off again.

  rooms/NAME/room.json    who works here, what was asked, what it brings closer, and which version of each file it began from
  rooms/NAME/rappid.json  its RAPP/1 identity, made once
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
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import unicodedata
import uuid
from pathlib import Path, PurePosixPath

NAME = re.compile(r"(?=.{1,60}\Z)[a-z0-9]+(-[a-z0-9]+)*\Z")  # What RAPP/1 section 6.1 takes as a slug.
RAPPID = re.compile(r"rappid:@[a-z0-9]+(-[a-z0-9]+)*/[a-z0-9]+(-[a-z0-9]+)*:[0-9a-f]{64}\Z")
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
    # A RAPP/1 egg (section 9.1) refuses these too, so a room that holds one could not travel.
    for p in parts:
        if p != unicodedata.normalize("NFC", p) or p[-1] in ". " or any(c < " " for c in p) \
                or re.fullmatch(r"con|prn|aux|nul|com[1-9]|lpt[1-9]", p.split(".")[0].lower()):
            raise No(f"{path!r} is no name that every computer can keep")
    return path


def source(top, base):
    """Which repository and which commit the room lies over, in the words of rapp-cicd/1. A stranger can fetch it from this."""
    at = re.search(r"github\.com[:/]+([A-Za-z0-9-]+)/([A-Za-z0-9._-]+?)(?:\.git)?/?\Z", line(top, "remote", "get-url", "origin", ok=False) or "")
    if not at:
        raise No("origin is no repository on GitHub, so nobody could tell what this room lies over")
    return at[1].lower(), {"repository": f"https://github.com/{at[1]}/{at[2]}", "object_format": line(top, "rev-parse", "--show-object-format"),
                           "commit": line(top, "rev-parse", "--verify", base + "^{commit}"), "tree": line(top, "rev-parse", "--verify", base + "^{tree}")}


def room(top, name):
    if not NAME.match(name):
        raise No(f"{name!r} is no name for a room: small letters, digits and -")
    at = top / "rooms" / name
    if any(p.is_symlink() for p in (top / "rooms", at, at / "files", at / "room.json", at / "rappid.json")):
        raise No(f"{name} is or holds a link")
    try:
        said = json.loads((at / "room.json").read_text(encoding="utf-8"))
        began, gone = dict(said["began"]), list(said["gone"])
        if not all(v is None or re.fullmatch(r"\d{6} [0-9a-f]{40,64}", v) for v in began.values()):
            raise ValueError
        if not all(v in ("100644", "100755") for v in dict(said["mode"]).values()):
            raise ValueError
        if not RAPPID.match(json.loads((at / "rappid.json").read_text(encoding="utf-8"))["rappid"]):
            raise ValueError
    except FileNotFoundError:
        raise No(f"There is no whole room {name}") from None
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


def paths(at, *args, **how):
    return [p for p in git(at, *args, **how).decode().split("\0") if p]


def tree(folder, scratch, was):
    """The fingerprint of all that lies in the folder now, but for what git ignores. Its own index stays as it is.
    What the room held already is seen also where git ignores it by now."""
    env = {"GIT_INDEX_FILE": str(Path(scratch) / "index")}
    git(folder, "read-tree", was["base"], env=env)
    git(folder, "add", "-A", env=env)
    held = [p for p in paths(folder, "diff", "--name-only", "--no-renames", "-z", was["base"], was["tree"])
            if (folder / p).is_file() or (folder / p).is_symlink()]
    if held:
        git(folder, "--literal-pathspecs", "add", "-f", "--pathspec-from-file=-", "--pathspec-file-nul", env=env, put="\0".join(held).encode())
    return line(folder, "write-tree", env=env)


def entry(at, rev, path):
    """(mode, blob) of a file in a commit or tree, or None."""
    row = line(at, "--literal-pathspecs", "ls-tree", rev, "--", path)
    return (row.split()[0], row.split()[2]) if row and row.split()[1] == "blob" else None


def over(top, names, base):
    """{path: (mode, bytes) or None} for main with the rooms over it, and [(room, the other, path)] that don't go together."""
    now, by, clash = {}, {}, []
    for name in names:
        said, here, began, gone = room(top, name)
        for path in [*here, *(p for p in gone if p not in here)]:
            on_main = entry(top, base, path)
            if path in now:
                there = now[path]
            else:
                there = on_main and (on_main[0], git(top, "cat-file", "blob", on_main[1]))
            old_mode, old_blob = began[path].split() if began.get(path) else (None, None)
            old = git(top, "cat-file", "blob", old_blob, ok=False) if old_blob else None
            if began.get(path) and old is None:
                raise No(f"{name} began from a version of {path} that this copy of the repository doesn't have")
            if path in gone and path not in here:
                mine = None
            else:
                mode = said["mode"].get(path, "100644")  # Written down, since neither Windows nor an egg keeps the bit.
                if there and mode == old_mode:
                    mode = there[0]  # Only the other side can have changed it.
                # Through git, so that line ends made for Windows are no change.
                mine = (mode, git(top, "cat-file", "blob", line(top, "hash-object", "-w", "--path", path, str(here[path]))))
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


def looks(top, name):
    """What the room holds now, as one fingerprint. A save over a room that somebody else changed since is refused."""
    said, here, _, _ = room(top, name)
    return hashlib.sha256(repr([json.dumps(said, sort_keys=True), *((p, f.read_bytes().replace(b"\r\n", b"\n")) for p, f in here.items())]).encode()).hexdigest()


def mark(folder):
    where = line(folder, "rev-parse", "--absolute-git-dir", ok=False) if folder.is_dir() else None
    f = Path(where) / MARK if where else None
    # Only a folder that load made. In any other one, the project itself above all, nothing is ever taken off.
    if not f or not f.is_file() or Path(line(folder, "rev-parse", "--show-toplevel")).resolve() != folder.resolve():
        raise No(f"{folder} wasn't made by load, or that load was stopped at once. Take another folder")
    return f, json.loads(f.read_text(encoding="utf-8"))


def unsaved(folder, was):
    with tempfile.TemporaryDirectory() as t:
        now = tree(folder, t, was)
    return [] if now == was["tree"] else line(folder, "diff", "--name-only", "--no-renames", was["tree"], now).splitlines()


def take_off(folder):
    f, was = mark(folder)
    left = unsaved(folder, was)
    if left:
        raise No("Not saved yet, so nothing was taken off: " + ", ".join(left[:8]) + (" ..." if len(left) > 8 else ""))
    if was["tree"] != line(folder, "rev-parse", was["base"] + "^{tree}"):
        # A room can be gone from the project by now (a branch change, a clean). Then this is the only copy.
        kept = line(folder, "-c", "user.name=workroom", "-c", "user.email=workroom@example.invalid",
                    "commit-tree", was["tree"], "-p", was["base"], "-m", "What lay here: " + ", ".join(was["rooms"]))
        git(folder, "update-ref", f"refs/workrooms/{kept[:12]}", kept)
        print(f"git keeps what lay there as refs/workrooms/{kept[:12]}")
    f.write_text(json.dumps({**was, "rooms": []}), encoding="utf-8")
    git(folder, "update-ref", "--no-deref", "HEAD", was["base"])
    git(folder, "read-tree", "--reset", was["tree"])
    git(folder, "read-tree", "--reset", "-u", was["base"])
    with tempfile.TemporaryDirectory() as t:
        if tree(folder, t, {**was, "tree": was["base"]}) != line(folder, "rev-parse", "HEAD^{tree}"):
            raise No(f"{folder} is not what main was. Something lies there that no room holds, and it was left: git status names it")
    return f, was


def lay(top, now, base):
    """The tree of main with these files over it, made before any folder is touched."""
    rows = b"".join(b"0 " + b"0" * 40 + b"\t" + p.encode() + b"\0" for p, v in now.items() if v is None)
    for path, v in now.items():
        if v:
            rows += f"{v[0]} {git(top, 'hash-object', '-w', '--stdin', put=v[1]).decode().strip()}\t{path}".encode() + b"\0"
    new = {p for p, v in now.items() if v}
    with tempfile.TemporaryDirectory() as t:
        env = {"GIT_INDEX_FILE": str(Path(t) / "index")}
        git(top, "read-tree", base, env=env)
        git(top, "update-index", "-z", "--index-info", put=rows, env=env)
        all_ = {p for p in git(top, "ls-files", "-z", env=env).decode().split("\0") if p}
        if new - all_:
            raise No("A file and a folder want the same place: " + ", ".join(sorted(new - all_)))
        folded = {}
        for p in [*sorted(all_ - new), *sorted(new)]:
            for q in [p, *map(str, PurePosixPath(p).parents)]:
                if folded.setdefault(q.casefold(), q) != q and p in new:
                    raise No(f"{q} and {folded[q.casefold()]} are one place on a Mac or on Windows")
        return line(top, "write-tree", env=env)


def against(top, names, base):
    """What keeps these rooms from lying over main together, in words."""
    now, clash = over(top, names, base)
    if clash:
        return [f"{a} and {b} both change {path}" for a, b, path in clash]
    try:
        lay(top, now, base)
    except No as why:
        return [f"{' and '.join(names)}: {why}"]
    return []


def load(top, folder, names, base):
    if len(set(names)) != len(names):
        raise No("One room lies over main once")
    base = line(top, "rev-parse", "--verify", base + "^{commit}")  # Once: a fetch can move it while this runs.
    before = {n: looks(top, n) for n in names}
    now, clash = over(top, names, base)
    if clash:
        raise No("\n".join(f"{a} and {b} both change {path}" for a, b, path in clash) + "\nNothing was loaded.")
    goal = lay(top, now, base)
    if folder.exists():
        f, _ = take_off(folder)  # Used again, so what it installed for itself stays.
        git(folder, "checkout", "-q", "--detach", base)
    else:
        git(top, "worktree", "add", "-q", "--detach", str(folder), base)
        f = Path(line(folder, "rev-parse", "--absolute-git-dir")) / MARK
    f.write_text(json.dumps({"rooms": [], "base": base, "tree": line(folder, "rev-parse", "HEAD^{tree}")}), encoding="utf-8")
    git(folder, "read-tree", "--reset", "-u", goal)
    git(folder, "read-tree", base)
    f.write_text(json.dumps({"rooms": names, "base": base, "tree": goal, "looks": before}), encoding="utf-8")


def save(top, folder):
    """The room becomes what FOLDER is beyond main. It then begins from the main that it was loaded over."""
    if folder == top.resolve():
        raise No("Run save from the project, not from inside the folder")
    f, was = mark(folder)
    if not was["rooms"]:
        raise No("No room lies here: it came off, or a load was stopped halfway")
    if len(was["rooms"]) != 1:
        raise No("Several rooms lie here, so it isn't clear whose work this is. Load your own alone, and save there.")
    name = was["rooms"][0]
    if looks(top, name) != was["looks"].get(name):
        raise No(f"rooms/{name} is not what it was when you loaded or saved here: somebody changed it, or this copy of the project is on another branch. "
                 "Your files in the folder are untouched. Bring that room back, or open one of your own")
    if line(folder, "rev-parse", "HEAD") != was["base"]:
        raise No(f"{folder} has commits of its own. git reset --soft {was['base']} keeps your files; then save")
    said = room(top, name)[0]
    with tempfile.TemporaryDirectory() as t:
        now = tree(folder, t, was)
    rows = git(folder, "diff-tree", "-r", "-z", "--no-renames", was["base"], now).decode().split("\0")[:-1]
    files, began, gone = {}, {}, []
    for about, path in zip(rows[::2], rows[1::2]):
        was_mode, mode, old, new, kind = about.lstrip(":").split()
        safe(path)
        if kind != "D" and mode not in ("100644", "100755"):
            raise No(f"{path} is a link or a repository of its own; a room holds plain files")
        began[path] = None if kind == "A" else f"{was_mode} {old}"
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
    write(top, name, "room.json", {**said, "source": source(top, was["base"])[1], "began": began, "gone": gone,
                                  "mode": {path: mode for path, (mode, _) in files.items()}})
    f.write_text(json.dumps({**was, "tree": now, "looks": {name: looks(top, name)}}), encoding="utf-8")
    return name, len(began), paths(folder, "ls-files", "-z", "-o", "-i", "--exclude-standard", "--directory")


def write(top, name, what, said):
    at = top / "rooms" / name / what
    at.parent.mkdir(parents=True, exist_ok=True)
    new = at.with_name(what + ".new")
    new.write_text(json.dumps(said, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(new, at)  # Whole or not at all.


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
            owner, over_what = source(top, a.base)
            # RAPP/1 section 6.2: the tail comes from chance, once, and never from the name.
            tail = hashlib.sha256(b"rapp/1:rappid\n" + uuid.uuid4().bytes).hexdigest()
            write(top, a.name, "rappid.json", {"schema": "rapp/1", "rappid": f"rappid:@{owner}/{a.name}:{tail}"})
            write(top, a.name, "room.json", {"name": a.name, "who": a.who, "asked": a.asked, "serves": a.serves, "source": over_what,
                                             "began": {}, "gone": [], "mode": {}})
            print(f"rooms/{a.name} is open. Next: python3 scripts/workroom.py load ../{a.name} {a.name}")
        elif a.do == "load":
            load(top, a.folder.resolve(), a.names, a.base)
            print(f"{', '.join(a.names)} over {line(top, 'rev-parse', '--short', a.base)} in {a.folder}")
        elif a.do == "save":
            name, count, ignored = save(top, a.folder.resolve())
            print(f"rooms/{name} holds {count} file(s) now. Commit that folder, and nothing else with it.")
            if ignored:
                print("Not saved, because git ignores it: " + ", ".join(ignored[:8]) + (" ..." if len(ignored) > 8 else ""))
        elif a.do == "unload":
            f, was = take_off(a.folder.resolve())
            f.write_text(json.dumps({**was, "rooms": [], "tree": line(a.folder, "rev-parse", "HEAD^{tree}")}), encoding="utf-8")
            print(f"{', '.join(was['rooms']) or 'Nothing'} came off. {a.folder} is main again, byte for byte.")
        elif a.do == "clash":
            names, found, fit = a.names or rooms(top), [], []
            base = line(top, "rev-parse", "--verify", a.base + "^{commit}")
            for name in names:
                try:
                    found += (alone := against(top, [name], base))
                    if alone:
                        continue  # It has to be loaded over the newest main first; with others it would only say the same again.
                    for other in fit:
                        found += against(top, [other, name], base)
                    fit.append(name)
                except No as why:
                    found.append(f"{name}: {why}")
            print(*found, sep="\n", end="\n" if found else "")
            print(f"{len(names)} room(s), {len(found)} place(s) where two don't go together")
            return 1 if found else 0
        else:
            for name in rooms(top):
                try:
                    said, here, _, gone = room(top, name)
                except No as why:
                    print(f"{name}: {why}")
                    continue
                print(f"{name}: {said.get('asked', '')} ({said.get('who', '')}; {len(here) + len(gone)} files; for: {said.get('serves', '')})")
    except No as why:
        print(why, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
