"""ColdStore: puts a folder you no longer use into a private repository of your own on GitHub, checks every file of that copy, and only
then moves the folder to the Trash. And brings it back. Needs no model; needs the GitHub command (gh), signed in.

What keeps your work safe, in this order:
1. A folder is held, and stays, when something in it changed in the last days, looks like a password or a key, or is Git work that is only here.
2. The repository has to be private. That is asked of GitHub each time, before anything leaves.
3. The copy is fetched back whole and every file compared by its sha256. The original must not have changed meanwhile.
4. It goes to the Trash, not away: the room comes back when you empty that.
Kept are contents, links, dates and permissions. Finder tags and other extras of the system are not.
It goes up in pieces, so that a full disk is no reason not to begin.
With a lock (ColdStore lock) it goes up encrypted, by the program age, with a key that only this computer has until you put it on paper.
"""
import hashlib
import contextlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import quote

try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            self.name, self.metadata = name, metadata

__manifest__ = {
    "schema": "rapp-agent/1.0", "name": "@openrappter/cold_store", "version": "1.0.0", "display_name": "Cold store",
    "description": "Moves a folder to your own private GitHub repository, checks every file, then puts it in the Trash. And back.",
    "author": "openrappter", "tags": ["disk", "backup", "archive"], "category": "devtools", "requires_env": [], "dependencies": ["@rapp/basic_agent"],
}


def answer(message, status="success", **more):
    return json.dumps({"status": status, "message": message, **more}, ensure_ascii=False)


def asks(title, detail, *about):
    """Nothing is done before a yes. The code stands for exactly this: when anything of it changes, the yes no longer counts.
    Only OpenRappter shows a card and keeps the code from the model. Anywhere else the model could say yes for the person, so there it is a no."""
    if os.environ.get("OPENRAPPTER_ASKS") != "1":
        return None, answer(f"{title}\n{detail}\nNothing is done: here nobody can ask the person without the model being able to answer for them. OpenRappter can, with the same words after: openrappter --task", "error")
    code = hashlib.sha256(json.dumps(about, sort_keys=True).encode()).hexdigest()[:16]
    return code, answer(f"{title}\n{detail}\nNothing is done yet. Only when the person says yes: the same call again with approved set to {code}.",
                        "asks", title=title, detail=detail, approved=code)


GB, REPO = 1e9, "openrappter-cold-store"
PIECE = int(os.environ.get("COLD_STORE_PIECE") or 400_000_000)
MAC = " Finder tags are not kept." if sys.platform == "darwin" else ""
QUIET_DAYS, BIG = 14, 0.3 * GB
NOT_THESE = {"Library", "Applications", "Desktop", "Documents", "Downloads", "Pictures", "Movies", "Music", "Public", "AppData", "snap", "Dropbox", "OneDrive", "Google Drive"}
KEY_NAME = re.compile(r"(^\.env($|\.)|\.env$|credential|passw(or)?[dt]|keychain|(^|[._-])(secrets?|(access|auth|api|bearer)?[._-]?tokens?)($|[._-])"
                      r"|^[._]netrc$|^\.(pypirc|pgpass|aws|ssh|gnupg|kube)$|^id_(rsa|dsa|ecdsa|ed25519)|\.(pem|p12|pfx|key|kdbx|age|ppk|jks)$)", re.I)
KEY_TEXT = re.compile(rb"""-----BEGIN [A-Z ]*PRIVATE KEY|AGE-SECRET-KEY-(PQ-)?1[A-Z0-9]{20,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}|\bsk-[A-Za-z0-9_-]{24,}|\bAKIA[0-9A-Z]{16}\b|\bnpm_[A-Za-z0-9]{36}|\b[rs]k_live_[A-Za-z0-9]{16,}|\bglpat-[A-Za-z0-9_-]{20,}|\bhf_[A-Za-z0-9]{30,}|\bAIza[A-Za-z0-9_-]{35}|(?i:aws_secret_access_key|_authtoken|db_password)[\"']?\s*[=:]\s*[\"']?[^\s$<{\"']{6,}|\bxox[abprs]-[A-Za-z0-9-]{20,}""")


class Held(Exception):
    pass


# A look by git must not write into the folder it looks at. And gh goes by its own sign-in: a token that another program was given can
# be for another account, or not good for this.
ENV = {**{k: v for k, v in os.environ.items() if k not in ("GH_TOKEN", "GITHUB_TOKEN")}, "GIT_OPTIONAL_LOCKS": "0"}


def member():
    """Asked by another computer of the pack: names and places on this one are its owner's own business."""
    return os.environ.get("OPENRAPPTER_FOR_MEMBER") == "1"


def run(*cmd):
    r = subprocess.run([str(c) for c in cmd], capture_output=True, encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL, env=ENV)
    if r.returncode:
        raise Held((r.stderr.strip().splitlines() or [f"{cmd[0]} failed"])[-1][:300])
    return r.stdout.strip()


def own(name):
    folder = Path(os.environ.get("COLD_STORE_HOME") or Path.home() / ".cold-store")
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    return folder / name


def notes(name):
    """One JSON object a line. A line that a full disk cut short does not take the others with it."""
    found = []
    with contextlib.suppress(OSError):
        for line in own(name).read_text(encoding="utf-8", errors="replace").splitlines():
            with contextlib.suppress(ValueError):
                found.append(json.loads(line))
    return [n for n in found if isinstance(n, dict) and "tag" in n]


def add_note(name, note):
    with open(own(name), "a", encoding="utf-8") as f:
        f.write("\n" + json.dumps(note, ensure_ascii=False) + "\n")
        f.flush()
        os.fsync(f.fileno())


def write_notes(name, left):
    new = own(name + ".new")
    new.write_text("".join(json.dumps(n, ensure_ascii=False) + "\n" for n in left), encoding="utf-8")
    os.replace(new, own(name))


def stored():
    return notes("receipts.jsonl")


def folder_named(name):
    home = Path.home().resolve()
    path = Path(name.strip().strip("\"'")).expanduser()
    path = path if path.is_absolute() else home / path
    if path.is_symlink() or not path.is_dir():
        raise Held(f"There is no folder {path}.")
    path = path.resolve()
    if home not in path.parents:
        raise Held("I store only folders inside your home folder.")
    parts = path.relative_to(home).parts
    if parts[0].startswith(".") or parts[0].casefold() in {"library", "appdata"} or (len(parts) == 1 and parts[0].casefold() in {n.casefold() for n in NOT_THESE}):
        raise Held(f"{path} belongs to the system or to your programs, or is one of your main folders. Name a folder inside it.")
    return path


def walk(folder):
    """Every file, link and folder, by its path inside the folder. What cannot be read ends it: a copy with a hole is no copy."""
    def stop(error):
        raise Held(f"I cannot read all of it: {error}")
    device = folder.stat().st_dev
    for here, folders, names in os.walk(folder, followlinks=False, onerror=stop):
        folders.sort()
        if os.stat(here).st_dev != device:
            raise Held(f"Another drive is mounted in it: {here}")
        for name in sorted(names + [d for d in folders if os.path.islink(os.path.join(here, d))]):
            yield Path(here, name)
        yield Path(here)


def git_holds(folder):
    """Git work that is only here."""
    for here, folders, names in os.walk(folder, followlinks=False):
        bare = "HEAD" in names and "objects" in folders and "refs" in folders
        if ".git" not in folders and ".git" not in names and not bare:
            continue
        try:
            if bare:
                if run("git", "-C", here, "log", "--branches", "--not", "--remotes", "--oneline", "-1"):
                    return f"{here} is a bare repository, and what is in it may be nowhere else"
                folders.clear()
                continue
            if ".git" in names:
                return f"{here} is a linked worktree or a submodule"
            trees = Path(here, ".git", "worktrees")
            if trees.is_dir() and any(trees.iterdir()):
                return f"{here} has linked worktrees elsewhere that need it"
            if run("git", "-C", here, "status", "--porcelain"):
                return f"{here} has changes that are not committed"
            if run("git", "-C", here, "stash", "list"):
                return f"{here} has stashed work"
            if run("git", "-C", here, "log", "HEAD", "--branches", "--not", "--remotes", "--oneline", "-1"):
                return f"{here} has commits that are not pushed"
        except (Held, OSError) as e:
            return f"Git cannot say whether {here} is safe ({e})"
        folders[:] = [d for d in folders if d != ".git"]
    return None


def keynote(path):
    """A presentation of Keynote ends in .key as well."""
    if path.suffix.lower() != ".key":
        return False
    if path.is_dir():
        return True
    with open(path, "rb") as f:
        return f.read(4) == b"PK\x03\x04"


def count(files):
    return sum(1 for name, _, _ in files if not name.endswith("/"))


def look_through(folder):
    """What the folder holds now, or the reason why it stays."""
    files, newest = [], 0.0
    for path in walk(folder):
        s = path.lstat()
        name = path.relative_to(folder).as_posix()
        if path.is_symlink():
            files.append((name, 0, os.readlink(path)))
            continue
        if ".git" not in Path(name).parts and KEY_NAME.search(path.name) and path != folder and not keynote(path):
            raise Held(f"{name} may hold a password or a key. Move it out first.")
        if path.is_dir():
            files.append((name + "/", 0, 0))
            continue
        if not path.is_file():
            raise Held(f"{name} is no ordinary file.")
        if sys.platform == "darwin" and not getattr(s, "st_flags", 0) & 0x20:  # 0x20: the system's own compression lives there
            with contextlib.suppress(OSError):
                if os.stat(f"{path}/..namedfork/rsrc").st_size:
                    raise Held(f"{name} has a resource fork, which my copy would lose.")
        newest = max(newest, s.st_mtime)
        files.append((name, s.st_size, s.st_mtime_ns))
    if not count(files):
        raise Held("It is empty.")
    if time.time() - newest < QUIET_DAYS * 86400:
        raise Held(f"Something in it changed in the last {QUIET_DAYS} days, so it is in use.")
    why = git_holds(folder)
    if why:
        raise Held(why + ".")
    return files


class Pieces(io.RawIOBase):
    """Takes the archive as it is made and sends it away in pieces, so that never more than one lies here."""
    def __init__(self, room, send):
        self.room, self.send, self.names, self.at = room, send, [], None

    def writable(self):
        return True

    def write(self, data):
        if self.at is None:
            self.names.append(f"part-{len(self.names) + 1:04d}")
            self.at = open(self.room / self.names[-1], "wb")
        self.at.write(data)
        if self.at.tell() >= PIECE:
            self.finish()
        return len(data)

    def finish(self):
        if self.at is not None:
            self.at.close()
            self.at = None
            path = self.room / self.names[-1]
            self.send(path)
            path.unlink()


class Back(io.RawIOBase):
    """The pieces again, one after the other, as one stream."""
    def __init__(self, repo, tag, names):
        self.repo, self.tag, self.left, self.now = repo, tag, list(names), None

    def readable(self):
        return True

    def readinto(self, into):
        while True:
            if self.now is None:
                if not self.left:
                    return 0
                self.now = subprocess.Popen(["gh", "release", "download", self.tag, "--repo", self.repo, "--pattern", self.left.pop(0), "--output", "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, env=ENV)
            data = self.now.stdout.read(len(into))
            if data:
                into[:len(data)] = data
                return len(data)
            self.now.stdout.close()
            if self.now.wait():
                raise Held("A piece could not be fetched back.")
            self.now = None

    def close(self):
        if self.now is not None:
            self.now.kill()
            self.now.stdout.close()
            self.now.wait()
            self.now = None
        super().close()


DECODER = "https://kody-w.github.io/RAR/cards/creatures.html"


def lock_key():
    return own("lock-key.txt")


def my_keys():
    """The public half of each key in the file."""
    if not (shutil.which("age") and shutil.which("age-keygen")):
        raise Held("Your lock needs the program age, which is not here. Get it at https://github.com/FiloSottile/age")
    try:
        return run("age-keygen", "-y", lock_key()).split()
    except Held:
        raise Held(f"The key in {lock_key()} is not whole. It is one line that begins with AGE-SECRET-KEY-1, all in capitals.") from None


def the_lock():
    """The public half that new folders are locked with. None: no lock was ever chosen. It is written down by itself, so that a key that is
    gone or is another one stops the work, instead of letting folders go up unlocked or locked with something that is on no paper."""
    there = own("lock.txt").exists()  # Also when it is empty, which a full disk can leave behind.
    written = own("lock.txt").read_text(encoding="utf-8").strip() if there else ""
    chosen = written or next((n["lock"] for n in reversed(stored()) if n.get("lock")), None)
    if not lock_key().exists():
        if chosen or there:
            raise Held(f"Your lock's key is not here any more. Open your sheets at {DECODER} and put the key back into {lock_key()} first.")
        return None
    keys = my_keys()
    if chosen and chosen not in keys:
        raise Held(f"{lock_key()} holds another key than the one your lock was made with. Put the right one back first.")
    chosen = chosen or keys[-1]
    if not written:
        write_lock(chosen)
    return chosen


def write_lock(public):
    """Whole or not at all."""
    new = own("lock.txt.new")
    with open(new, "w", encoding="utf-8") as f:
        f.write(public + "\n")
        f.flush()
        os.fsync(f.fileno())
    os.replace(new, own("lock.txt"))


def opens(lock):
    """Before anything is fetched: is the key here that it was locked with?"""
    if lock and not lock_key().exists():
        raise Held(f"Its key is not here any more. Open your sheets at {DECODER} and put the key back into {lock_key()} first.")
    if lock and lock not in my_keys():
        raise Held(f"It was locked with another key than the one in {lock_key()}.")


class Through(io.RawIOBase):
    """A stream that age locks or opens on its way. One thread pumps, so that neither side waits for the other for ever."""
    def __init__(self, other, lock=None):
        self.other, self.wrong, self.writes = other, None, lock is not None
        self.age = subprocess.Popen(["age", "-r", lock] if lock else ["age", "-d", "-i", str(lock_key())], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=ENV)
        self.pump = threading.Thread(target=self.move, daemon=True)
        self.pump.start()

    def move(self):
        try:
            if self.writes:
                for data in iter(lambda: self.age.stdout.read(1 << 16), b""):  # Small, so that a piece ends where it should.
                    self.other.write(data)
            else:
                for data in iter(lambda: self.other.read(1 << 20), b""):
                    self.age.stdin.write(data)
                self.age.stdin.close()
        except (Held, OSError, ValueError, subprocess.SubprocessError) as e:
            self.wrong = e
            self.age.kill()

    def writable(self):
        return self.writes

    def readable(self):
        return not self.writes

    def ended(self):
        self.pump.join()
        code = self.age.wait()
        if isinstance(self.wrong, Held):
            raise self.wrong
        if code or self.wrong:
            raise Held("The lock did not work" if self.writes else "The lock did not open: the key is another one, or the copy is damaged.")

    def write(self, data):
        try:
            self.age.stdin.write(data)
        except OSError:
            self.ended()
            raise
        return len(data)

    def readinto(self, into):
        data = self.age.stdout.read(len(into))
        into[:len(data)] = data
        if not data:
            self.ended()
        return len(data)

    def finish(self):
        with contextlib.suppress(OSError):
            self.age.stdin.close()
        self.ended()
        self.other.finish()

    def close(self):
        if not self.closed:
            if self.age.poll() is None:
                self.age.kill()
            fetching = getattr(getattr(self.other, "raw", None), "now", None)
            if fetching is not None:  # Else the thread waits for GitHub, and we for the thread.
                fetching.kill()
            self.pump.join()
            self.age.wait()
            for end in (self.age.stdin, self.age.stdout):
                with contextlib.suppress(OSError):
                    end.close()
            if not self.writes:
                self.other.close()
        super().close()


def sealed(data, lock, back=False):
    """The list of files, which names them all, goes the same way as the files."""
    if not lock:
        return data
    r = subprocess.run(["age", "-d", "-i", str(lock_key())] if back else ["age", "-r", lock], input=data, capture_output=True, env=ENV)
    if r.returncode:
        raise Held("The lock did not open: the key is another one, or the copy is damaged." if back else "The lock did not work.")
    return r.stdout


def the_list(repo, tag, lock):
    r = subprocess.run(["gh", "release", "download", tag, "--repo", repo, "--pattern", "files.json", "--output", "-"], stdin=subprocess.DEVNULL, capture_output=True, env=ENV)
    if r.returncode:
        raise Held("The list of files could not be fetched back.")
    return json.loads(sealed(r.stdout, lock, back=True))


class Reading:
    """A file on its way into the archive: its sum is taken from the very bytes that go in, and no key goes with them."""
    def __init__(self, file, name):
        self.file, self.name, self.sum, self.tail = file, name, hashlib.sha256(), b""

    def read(self, n=-1):
        data = self.file.read(n)
        self.sum.update(data)
        if KEY_TEXT.search(self.tail + data):
            raise Held(f"{self.name} holds what looks like a key. Move it out first.")
        self.tail = data[-200:]
        return data


def the_repo():
    if not shutil.which("gh"):
        raise Held("I need the GitHub command here. Get it at https://cli.github.com and sign in with: gh auth login")
    try:
        return run("gh", "api", "user", "--jq", ".login") + "/" + REPO
    except Held:
        given = {k: os.environ[k] for k in ("GH_TOKEN", "GITHUB_TOKEN") if os.environ.get(k)}
        if not given:
            raise Held("The GitHub command is not signed in here. Sign in with: gh auth login") from None
        ENV.update(given)  # No sign-in of its own, only a token.
        return run("gh", "api", "user", "--jq", ".login") + "/" + REPO


def private(repo, make=False):
    try:
        seen = run("gh", "repo", "view", repo, "--json", "visibility", "--jq", ".visibility")
    except Held:
        if not make:
            raise
        run("gh", "repo", "create", repo, "--private", "--add-readme", "--description", "Folders that left my computer. Private.")
        seen = run("gh", "repo", "view", repo, "--json", "visibility", "--jq", ".visibility")
    if seen != "PRIVATE":
        raise Held(f"{repo} is not private, so nothing goes there.")


def compare(repo, tag, pieces, sums, into=None, lock=None):
    """Read the stored copy to its end and compare each file; with `into`, also lay it down there."""
    seen, modes = {}, []
    back = io.BufferedReader(Back(repo, tag, pieces), 1 << 20)
    with (io.BufferedReader(Through(back), 1 << 20) if lock else back) as stream, tarfile.open(fileobj=stream, mode="r|gz") as tar:
        for m in tar:
            if m.name.startswith("/") or ".." in Path(m.name).parts or m.name not in sums:
                raise Held(f"The copy holds something that was not in the folder: {m.name}")
            target = into / m.name if into else None
            if target:
                inside = target if m.name == "." else target.parent
                inside.mkdir(parents=True, exist_ok=True, mode=0o700)
                real, top = inside.resolve(), into.resolve()
                if real != top and top not in real.parents:
                    raise Held(f"{m.name} would land outside of its folder.")
            if m.isdir():
                seen[m.name] = "folder"
                if target:
                    target.mkdir(exist_ok=True, mode=0o700)
                    modes.append((target, m.mode & 0o777, m.mtime))
            elif m.issym():
                seen[m.name] = "link " + m.linkname
                if target:
                    target.symlink_to(m.linkname)
                    if os.utime in os.supports_follow_symlinks:  # The link's own date, not that of what it leads to.
                        os.utime(target, (m.mtime, m.mtime), follow_symlinks=False)
            elif m.isreg():
                h, source, out = hashlib.sha256(), tar.extractfile(m), open(target, "xb") if target else None
                try:
                    for data in iter(lambda: source.read(1 << 20), b""):
                        h.update(data)
                        if out:
                            out.write(data)
                finally:
                    if out:
                        out.close()
                if target:
                    os.chmod(target, m.mode & 0o777)
                    os.utime(target, (m.mtime, m.mtime))
                seen[m.name] = h.hexdigest()
    if seen != sums:
        raise Held("The stored copy is not the same as the folder.")
    for target, mode, mtime in sorted(modes, key=lambda x: len(x[0].parts), reverse=True):  # Last: a folder may be closed to writing.
        os.utime(target, (mtime, mtime))
        os.chmod(target, mode)


def to_trash(folder, files):
    """Out of reach first, then a last look: what was written after the comparison is in no copy."""
    aside = folder.with_name(f".cold-store-{os.getpid()}-{folder.name}")
    add_note("aside.jsonl", {"tag": aside.name, "pid": os.getpid(), "aside": str(aside), "folder": str(folder)})  # Cut off here, it is put back next time.
    os.rename(folder, aside)
    try:
        if look_through(aside) != files:
            raise Held("It changed at the last moment")
        into_trash(aside, folder)
    except BaseException:
        os.rename(aside, folder)
        raise


def put_back():
    """A folder that was out of reach for its last look when the program was ended goes back to its name."""
    left = []
    for note in notes("aside.jsonl"):
        aside, folder = Path(note["aside"]), Path(note["folder"])
        if not os.path.lexists(aside):
            continue
        try:
            os.kill(note["pid"], 0)
            alive = True
        except ProcessLookupError:
            alive = False
        except OSError:
            alive = True
        if alive and note["pid"] != os.getpid() or os.path.lexists(folder):
            left.append(note)
        else:
            try:
                os.rename(aside, folder)
            except OSError:  # Its place is closed to us now. That stops nothing else.
                left.append(note)
    if own("aside.jsonl").exists():
        write_notes("aside.jsonl", left)


def into_trash(aside, folder):
    base = Path.home() / (".Trash" if sys.platform == "darwin" else ".local/share/Trash/files")
    base.mkdir(parents=True, exist_ok=True)
    target = base / f"{folder.name} {time.strftime('%Y-%m-%d %H.%M.%S')}"
    os.rename(aside, target)
    if sys.platform != "darwin":
        info = base.parent / "info"
        with contextlib.suppress(OSError):  # Only the way back in the file manager hangs on it.
            info.mkdir(exist_ok=True)
            (info / f"{target.name}.trashinfo").write_text(f"[Trash Info]\nPath={quote(str(folder))}\nDeletionDate={time.strftime('%Y-%m-%dT%H:%M:%S')}\n", encoding="utf-8")


def forget_unfinished():
    """What was cut off left pieces at GitHub. They go before the next one begins."""
    done, left = {n["tag"] for n in stored()}, []
    for note in notes("unfinished.jsonl"):
        if note["tag"] not in done:
            try:
                run("gh", "release", "delete", note["tag"], "--repo", note["repo"], "--yes", "--cleanup-tag")
            except Held as e:
                if "not found" not in str(e).lower():
                    left.append(note)
    write_notes("unfinished.jsonl", left)


def store(folder, files, repo, agreed):
    import fcntl
    with open(own("lock"), "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise Held("I am storing another folder right now. Ask again when that is done.") from None
        return store_alone(folder, files, repo, agreed)


def store_alone(folder, files, repo, agreed):
    for name, _, _ in files:  # All of it is read for keys before the first byte leaves.
        path = folder / name
        if not name.endswith("/") and not path.is_symlink():
            with open(path, "rb") as f:
                source = Reading(f, name)
                while source.read(1 << 20):
                    pass
    lock = the_lock()
    if lock != agreed:  # Between the yes and now.
        raise Held("Your lock changed meanwhile. Ask again.")
    private(repo, make=True)
    forget_unfinished()
    room = own("room")
    shutil.rmtree(room, ignore_errors=True)
    room.mkdir(mode=0o700)
    tag = re.sub(r"[^a-z0-9]+", "-", folder.name.lower()).strip("-")[:40]
    tag = (tag or "folder") + time.strftime("-%Y%m%d-%H%M%S")
    add_note("unfinished.jsonl", {"tag": tag, "repo": repo})
    run("gh", "release", "create", tag, "--repo", repo, "--title", folder.name, "--notes", "Being filled. Not complete until it says so.")
    out = None
    try:
        sums = {}
        pieces = Pieces(room, lambda path: run("gh", "release", "upload", tag, path, "--repo", repo))
        out = Through(pieces, lock) if lock else pieces
        with tarfile.open(fileobj=out, mode="w|gz", format=tarfile.PAX_FORMAT) as tar:
            for name, _, _ in files:
                path = folder / name
                m = tar.gettarinfo(str(path), arcname=name.rstrip("/"))
                m.uname = m.gname = ""
                if m.islnk():  # Linked twice in the folder: each is stored whole.
                    m.type, m.linkname, m.size = tarfile.REGTYPE, "", path.stat().st_size
                if m.isreg():
                    with open(path, "rb") as f:
                        source = Reading(f, name)
                        tar.addfile(m, source)
                    sums[m.name] = source.sum.hexdigest()
                else:
                    tar.addfile(m)
                    sums[m.name] = "link " + m.linkname if m.issym() else "folder"
        out.finish()
        note = room / "files.json"
        note.write_bytes(sealed(json.dumps(sums, ensure_ascii=False).encode(), lock))
        run("gh", "release", "upload", tag, note, "--repo", repo)
        if the_list(repo, tag, lock) != sums:
            raise Held("The list of files did not arrive as it was.")
        compare(repo, tag, pieces.names, sums, lock=lock)
        if look_through(folder) != files:
            raise Held("It changed while I stored it, so it stays.")
        run("gh", "release", "edit", tag, "--repo", repo, "--notes", f"Complete. {count(files)} files, each compared after it was fetched back. By hand: gh release download {tag} --repo {repo}, then: cat part-* | {'age -d -i lock-key.txt | ' if lock else ''}tar xz")
    except BaseException:
        if lock and out:  # Its thread must not send another piece.
            out.close()
        try:
            run("gh", "release", "delete", tag, "--repo", repo, "--yes", "--cleanup-tag")
        except (Held, OSError):
            print(f"Pieces of {tag} are still at GitHub; the next store removes them.", file=sys.stderr)
        raise
    finally:
        shutil.rmtree(room, ignore_errors=True)
    note = {"tag": tag, "repo": repo, "folder": str(folder), "bytes": sum(s for _, s, _ in files), "files": count(files), "pieces": pieces.names, "at": time.strftime("%Y-%m-%d"), **({"lock": lock} if lock else {})}
    add_note("receipts.jsonl", note)
    # It is finished. Were it still in that list, a lost receipt would have the next store delete the only copy.
    write_notes("unfinished.jsonl", [n for n in notes("unfinished.jsonl") if n["tag"] != tag])
    return note


def unused(seconds=40):
    """Big folders of the home folder that nobody touched for a while. Main folders are left alone here: looking into them can need a permission."""
    end, found = time.time() + seconds, []
    for folder in sorted(Path.home().iterdir()):
        if folder.name.startswith(".") or folder.name.casefold() in {n.casefold() for n in NOT_THESE} or folder.is_symlink() or not folder.is_dir():
            continue
        size, newest = 0, 0.0
        for here, folders, names in os.walk(folder, followlinks=False):
            if time.time() > end:
                return found, False
            for name in names:
                try:
                    s = os.lstat(os.path.join(here, name))
                except OSError:
                    continue
                size, newest = size + s.st_size, max(newest, s.st_mtime)
            if time.time() - newest < QUIET_DAYS * 86400:
                break
        else:
            if size > BIG:
                found.append((size, folder, int((time.time() - newest) / 86400)))
    return sorted(found, reverse=True)[:10], True


class ColdStoreAgent(BasicAgent):
    def __init__(self):
        self.name = "ColdStore"
        self.metadata = {"name": self.name, "description": "Frees room by moving a folder that is no longer used to the person's own private GitHub repository. look: big folders nobody touched lately. store: back one up, check every file, then move it to the Trash; it asks first. list: what is stored. restore: bring one back. lock: from now on encrypt what is stored, with a key of their own; it asks first.",
                         "asks_first": ["store", "restore", "lock"], "takes_seconds": 7200,
                         "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["look", "store", "list", "restore", "lock"], "description": "look and list change nothing"},
                                        "query": {"type": "string", "description": "store: the folder. restore: its name in list"}, "approved": {"type": "string", "description": "The code from the first call, only after the person said yes."}}, "required": []}}
        super().__init__(self.name, self.metadata)

    def perform(self, action="look", query="", approved="", **kwargs):
        try:
            if sys.platform != "win32":
                put_back()
            return getattr(self, "do_" + (action if action in ("look", "store", "list", "restore", "lock") else "look"))(query or "", approved)
        except Exception as e:
            if member():
                return answer("That cannot be done there. The reason is for its owner: ask on that computer.", "error")
            if not isinstance(e, (Held, OSError, ValueError, tarfile.TarError, subprocess.SubprocessError)):
                raise
            if not isinstance(e, Held):
                return answer(f"That did not work: {e}{' The folder is where it was.' if action == 'store' else ''}", "error")
            return answer(f"{e}{' Nothing here was changed.' if action == 'store' else ''}", "error")

    def do_look(self, query, approved):
        found, whole = unused()
        if member():
            return answer(f"{len(found)} big folders nobody touched lately, {sum(s for s, _, _ in found) / GB:.1f} GB together. Which ones is for the owner to see." if found else "I found no big folder that is no longer used.")
        lines = [f"- {f.name}: {s / GB:.1f} GB, untouched for {days} days" for s, f, days in found]
        return answer("\n".join(["Big folders nobody touched lately:" if lines else "I found no big folder that is no longer used.", *lines, *(["Store one with: ColdStore store <name>"] if lines and sys.platform != "win32" else []), *([] if whole else ["I stopped looking after 40 seconds, so there may be more."])]))

    def do_store(self, query, approved):
        if sys.platform == "win32":
            raise Held("I cannot do this on Windows yet: I cannot use the Recycle Bin.")
        if not query.strip():
            raise Held("Say which folder.")
        folder = folder_named(query)
        files, repo, lock = look_through(folder), the_repo(), the_lock()
        size = sum(s for _, s, _ in files)
        code, question = asks(f"Move {folder.name} ({size / GB:.2f} GB) to your private GitHub?", f"{folder}\n{count(files)} files go to {repo} (made if it is not there, always private){', locked with your key: without it nobody can open them' if lock else ''}. Each is fetched back and compared. Then the folder goes to the Trash.{MAC}", "store", str(folder), repo, files, lock)
        if not code or approved != code:
            return question
        note = store(folder, files, repo, lock)
        try:
            if lock and the_lock() != lock:  # A copy that nobody can open is none.
                raise Held("its key is not here any more, and without it the copy can't be opened. Don't delete the folder until the key is back")
            to_trash(folder, files)
        except (Held, OSError) as e:
            if member():
                raise
            return answer(f"{folder.name} is stored and every file was compared, but it is still here too: {e}. Look at it before you delete it. Back again with: ColdStore restore {note['tag']}")
        return answer(f"{folder.name} is stored, every one of its {count(files)} files was compared, and it is in the Trash. {size / GB:.2f} GB come free when you empty that. Back again with: ColdStore restore {note['tag']}")

    def do_lock(self, query, approved):
        if member() or sys.platform == "win32":
            raise Held("A lock is made on the computer it is for, and not on Windows yet.")
        if the_lock():
            return answer(f"There is a lock already, and new folders go up encrypted. Its key lies in {lock_key()}. On paper: {DECODER}")
        if not (shutil.which("age") and shutil.which("age-keygen")):
            raise Held("I need the program age for that. Get it at https://github.com/FiloSottile/age")
        code, question = asks("Lock what goes to the cold store from now on?", f"A new key is made in {lock_key()}. Without it nobody can open the folders, you neither. So put it on paper the same day. "
                              "Folders stored before stay as they are. A folder's name, its size and the number of its files can still be seen in your repository.", "lock")
        if not code or approved != code:
            return question
        run("age-keygen", "-o", lock_key())
        os.chmod(lock_key(), 0o600)
        write_lock(my_keys()[-1])
        return answer(f"New folders are locked from now on. The key lies in {lock_key()}, and only there. Put it on paper today: open {DECODER}, choose \"Make private sheets\", and paste the line that begins with AGE-SECRET-KEY. "
                      "One sheet and your chant open it, or any two sheets. Never paste the key into a chat.")

    def do_list(self, query, approved):
        if member():
            return answer(f"{len(stored())} folders are stored, {sum(n['bytes'] for n in stored()) / GB:.1f} GB.")
        return answer("\n".join(f"- {n['tag']}: {n['folder']}, {n['bytes'] / GB:.2f} GB, {n['at']}" for n in stored()) or "Nothing is stored yet.")

    def do_restore(self, query, approved):
        note = next((n for n in reversed(stored()) if query.strip() and query.strip() in (n["tag"], Path(n["folder"]).name)), None)
        if not note:
            raise Held("I have stored nothing of that name. ColdStore list says what there is.")
        if member():
            code, question = asks(f"Bring {Path(note['folder']).name} back ({note['bytes'] / GB:.2f} GB)?", f"{note['folder']}\nIt is fetched from {note['repo']}.", "restore", note["tag"])
            if not code or approved != code:
                return question
        opens(note.get("lock"))
        the_repo()  # Which sign-in to go by.
        target = Path(note["folder"])
        if os.path.lexists(target):
            target = target.with_name(target.name + time.strftime(" back %Y-%m-%d %H.%M.%S"))
        if shutil.disk_usage(Path.home()).free < note["bytes"] * 1.1 + GB:
            raise Held("There is not enough room for it.")
        sums = the_list(note["repo"], note["tag"], note.get("lock"))
        target.parent.mkdir(parents=True, exist_ok=True)
        for left in target.parent.glob(".cold-store-back-*"):  # My own, of one that was cut off. None runs for three hours.
            if time.time() - left.stat().st_mtime > 3 * 3600:
                shutil.rmtree(left, ignore_errors=True)
        part = Path(tempfile.mkdtemp(prefix=".cold-store-back-", dir=target.parent))
        try:
            compare(note["repo"], note["tag"], note["pieces"], sums, part, note.get("lock"))
            os.rename(part, target)
        except BaseException:
            shutil.rmtree(part, ignore_errors=True)
            raise
        return answer("It is back, every file compared." if member() else f"It is back, every file compared: {target}")


if __name__ == "__main__":
    print(json.loads(ColdStoreAgent().perform(**json.loads(sys.argv[1] if len(sys.argv) > 1 else "{}")))["message"])
