"""ColdStore: puts a folder you no longer use into a private repository of your own on GitHub, checks every file of that copy, and only
then moves the folder to the Trash. And brings it back. Needs no model; needs the GitHub command (gh), signed in.

What keeps your work safe, in this order:
1. A folder is held, and stays, when something in it changed in the last days, looks like a password or a key, or is Git work that is only here.
2. The repository has to be private. That is asked of GitHub each time, before anything leaves.
3. The copy is fetched back whole and every file compared by its sha256. The original must not have changed meanwhile.
4. It goes to the Trash, not away: the room comes back when you empty that.
It goes up in pieces, so that a full disk is no reason not to begin.
"""
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from pathlib import Path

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
    """Nothing is done before a yes. The code stands for exactly this: when anything of it changes, the yes no longer counts."""
    code = hashlib.sha256(json.dumps(about, sort_keys=True).encode()).hexdigest()[:16]
    return code, answer(f"{title}\n{detail}\nNothing is done yet. Only when the person says yes: the same call again with approved set to {code}.",
                        "asks", title=title, detail=detail, approved=code)


GB, REPO = 1e9, "openrappter-cold-store"
PIECE = int(os.environ.get("COLD_STORE_PIECE") or 400_000_000)
QUIET_DAYS, BIG = 14, 0.3 * GB
NOT_THESE = {"Library", "Applications", "Desktop", "Documents", "Downloads", "Pictures", "Movies", "Music", "Public", "AppData", "snap"}
KEY_NAME = re.compile(r"(^\.env($|\.)|credential|secret|passw|token|keychain|^id_(rsa|dsa|ecdsa|ed25519)|\.(pem|p12|pfx|key|kdbx|age)$)", re.I)
KEY_TEXT = re.compile(rb"-----BEGIN [A-Z ]*PRIVATE KEY|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}|\bsk-[A-Za-z0-9_-]{24,}|\bAKIA[0-9A-Z]{16}\b|\bxox[abprs]-[A-Za-z0-9-]{20,}")


class Held(Exception):
    pass


def run(*cmd, **more):
    r = subprocess.run([str(c) for c in cmd], capture_output=True, text=True, stdin=subprocess.DEVNULL, **more)
    if r.returncode:
        raise Held((r.stderr.strip().splitlines() or [f"{cmd[0]} failed"])[-1][:300])
    return r.stdout.strip()


def receipts():
    return Path(os.environ.get("COLD_STORE_HOME") or Path.home() / ".cold-store") / "receipts.jsonl"


def stored():
    try:
        return [json.loads(line) for line in receipts().read_text(encoding="utf-8").splitlines() if line.strip()]
    except OSError:
        return []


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
    if parts[0].startswith(".") or parts[0] in {"Library", "AppData"} or (len(parts) == 1 and parts[0] in NOT_THESE):
        raise Held(f"{path} belongs to the system or to your programs, or is one of your main folders. Name a folder inside it.")
    return path


def walk(folder):
    """Every file and link, by its path inside the folder. What cannot be read ends it: a copy with a hole is no copy."""
    def stop(error):
        raise Held(f"I cannot read all of it: {error}")
    device = folder.stat().st_dev
    for here, folders, names in os.walk(folder, followlinks=False, onerror=stop):
        folders.sort()
        if os.stat(here).st_dev != device:
            raise Held(f"Another drive is mounted in it: {here}")
        for name in sorted(names + [d for d in folders if os.path.islink(os.path.join(here, d))]):
            yield Path(here, name)
        if not names and not folders:
            yield Path(here)


def git_holds(folder):
    """Git work that is only here."""
    for here, folders, names in os.walk(folder, followlinks=False):
        if ".git" not in folders and ".git" not in names:
            continue
        try:
            if ".git" in names:
                return f"{here} is a linked worktree or a submodule"
            if run("git", "-C", here, "status", "--porcelain"):
                return f"{here} has changes that are not committed"
            if run("git", "-C", here, "stash", "list"):
                return f"{here} has stashed work"
            if run("git", "-C", here, "log", "--branches", "--not", "--remotes", "--oneline", "-1"):
                return f"{here} has commits that are not pushed"
        except (Held, OSError) as e:
            return f"Git cannot say whether {here} is safe ({e})"
        folders[:] = [d for d in folders if d != ".git"]
    return None


def look_through(folder):
    """What the folder holds now, or the reason why it stays."""
    files, newest = [], 0.0
    for path in walk(folder):
        s = path.lstat()
        name = path.relative_to(folder).as_posix()
        if path.is_symlink() or path.is_dir():
            files.append((name, 0, 0))
            continue
        if not path.is_file():
            raise Held(f"{name} is no ordinary file.")
        if KEY_NAME.search(path.name):
            raise Held(f"{name} may hold a password or a key. Move it out first.")
        newest = max(newest, s.st_mtime)
        files.append((name, s.st_size, s.st_mtime_ns))
    if not files:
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
                self.now = subprocess.Popen(["gh", "release", "download", self.tag, "--repo", self.repo, "--pattern", self.left.pop(0), "--output", "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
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


def compare(repo, tag, pieces, sums, into=None):
    """Read the stored copy to its end and compare each file; with `into`, also lay it down there."""
    seen = {}
    with io.BufferedReader(Back(repo, tag, pieces), 1 << 20) as stream, tarfile.open(fileobj=stream, mode="r|gz") as tar:
        for m in tar:
            if m.name.startswith("/") or ".." in Path(m.name).parts or m.name not in sums:
                raise Held(f"The copy holds something that was not in the folder: {m.name}")
            target = into / m.name if into else None
            if target:
                target.parent.mkdir(parents=True, exist_ok=True)
                if not target.parent.resolve().is_relative_to(into.resolve()):
                    raise Held(f"{m.name} would land outside of its folder.")
            if m.isdir():
                seen[m.name] = "folder"
                if target:
                    target.mkdir(exist_ok=True)
            elif m.issym():
                seen[m.name] = "link " + m.linkname
                if target:
                    target.symlink_to(m.linkname)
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
                    os.chmod(target, m.mode & 0o755)
                    os.utime(target, (m.mtime, m.mtime))
                seen[m.name] = h.hexdigest()
    if seen != sums:
        raise Held("The stored copy is not the same as the folder.")


def to_trash(folder):
    if sys.platform == "win32":
        raise Held("I cannot use the Recycle Bin here")
    base = Path.home() / (".Trash" if sys.platform == "darwin" else ".local/share/Trash/files")
    base.mkdir(parents=True, exist_ok=True)
    target = base / f"{folder.name} {time.strftime('%Y-%m-%d %H.%M.%S')}"
    if sys.platform != "darwin":
        info = base.parent / "info"
        info.mkdir(exist_ok=True)
        (info / f"{target.name}.trashinfo").write_text(f"[Trash Info]\nPath={folder}\nDeletionDate={time.strftime('%Y-%m-%dT%H:%M:%S')}\n")
    os.rename(folder, target)


def store(folder, files, repo):
    private(repo, make=True)
    tag = re.sub(r"[^a-z0-9]+", "-", folder.name.lower()).strip("-")[:40] + time.strftime("-%Y%m%d-%H%M%S")
    run("gh", "release", "create", tag, "--repo", repo, "--title", folder.name, "--notes", "Being filled. Not complete until it says so.")
    try:
        sums = {}
        with tempfile.TemporaryDirectory(prefix="cold-store-") as room:
            out = Pieces(Path(room), lambda path: run("gh", "release", "upload", tag, path, "--repo", repo))
            with tarfile.open(fileobj=out, mode="w|gz", format=tarfile.PAX_FORMAT) as tar:
                for name, _, _ in files:
                    path = folder / name
                    m = tar.gettarinfo(str(path), arcname=name)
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
            note = Path(room) / "files.json"
            note.write_text(json.dumps(sums, ensure_ascii=False), encoding="utf-8")
            run("gh", "release", "upload", tag, note, "--repo", repo)
        compare(repo, tag, out.names, sums)
        if look_through(folder) != files:
            raise Held("It changed while I stored it, so it stays.")
        run("gh", "release", "edit", tag, "--repo", repo, "--notes", f"Complete. {len(files)} files, each compared after it was fetched back.")
    except BaseException:
        try:
            run("gh", "release", "delete", tag, "--repo", repo, "--yes", "--cleanup-tag")
        except (Held, OSError):
            pass
        raise
    note = {"tag": tag, "repo": repo, "folder": str(folder), "bytes": sum(s for _, s, _ in files), "files": len(files), "pieces": out.names, "at": time.strftime("%Y-%m-%d")}
    receipts().parent.mkdir(parents=True, exist_ok=True)
    with open(receipts(), "a", encoding="utf-8") as f:
        f.write(json.dumps(note, ensure_ascii=False) + "\n")
    return note


def unused(seconds=40):
    """Big folders of the home folder that nobody touched for a while. Main folders are left alone here: looking into them can need a permission."""
    end, found = time.time() + seconds, []
    for folder in sorted(Path.home().iterdir()):
        if folder.name.startswith(".") or folder.name in NOT_THESE or folder.is_symlink() or not folder.is_dir():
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
        self.metadata = {"name": self.name, "description": "Frees room by moving a folder that is no longer used to the person's own private GitHub repository. look: big folders nobody touched lately. store: back one up, check every file, then move it to the Trash; it asks first. list: what is stored. restore: bring one back.",
                         "asks_first": ["store"], "takes_seconds": 7200,
                         "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["look", "store", "list", "restore"], "description": "look and list change nothing"},
                                        "query": {"type": "string", "description": "store: the folder. restore: its name in list"}, "approved": {"type": "string", "description": "The code from the first call, only after the person said yes."}}, "required": []}}
        super().__init__(self.name, self.metadata)

    def perform(self, action="look", query="", approved="", **kwargs):
        try:
            return getattr(self, "do_" + (action if action in ("look", "store", "list", "restore") else "look"))(query or "", approved)
        except Held as e:
            return answer(f"{e}{' Nothing here was changed.' if action == 'store' else ''}", "error")
        except (OSError, tarfile.TarError, subprocess.SubprocessError) as e:
            return answer(f"That did not work, and the folder is where it was: {e}", "error")

    def do_look(self, query, approved):
        found, whole = unused()
        lines = [f"- {f.name}: {s / GB:.1f} GB, untouched for {days} days" for s, f, days in found]
        return answer("\n".join(["Big folders nobody touched lately:" if lines else "I found no big folder that is no longer used.", *lines, *(["Store one with: ColdStore store <name>"] if lines else []), *([] if whole else ["I stopped looking after 40 seconds, so there may be more."])]))

    def do_store(self, query, approved):
        if not query.strip():
            raise Held("Say which folder.")
        folder = folder_named(query)
        files, repo = look_through(folder), the_repo()
        size = sum(s for _, s, _ in files)
        code, question = asks(f"Move {folder.name} ({size / GB:.2f} GB) to your private GitHub?", f"{folder}\n{len(files)} files go to {repo} (made if it is not there, always private). Each is fetched back and compared. Then the folder goes to the Trash.", "store", str(folder), repo, files)
        if approved != code:
            return question
        note = store(folder, files, repo)
        try:
            to_trash(folder)
        except (Held, OSError) as e:
            return answer(f"{folder.name} is stored and every file was compared, but it is still here too: {e}. You can delete it. Back again with: ColdStore restore {note['tag']}")
        return answer(f"{folder.name} is stored, every one of its {len(files)} files was compared, and it is in the Trash. {size / GB:.2f} GB come free when you empty that. Back again with: ColdStore restore {note['tag']}")

    def do_list(self, query, approved):
        return answer("\n".join(f"- {n['tag']}: {n['folder']}, {n['bytes'] / GB:.2f} GB, {n['at']}" for n in stored()) or "Nothing is stored yet.")

    def do_restore(self, query, approved):
        note = next((n for n in reversed(stored()) if query.strip() and query.strip() in (n["tag"], Path(n["folder"]).name)), None)
        if not note:
            raise Held("I have stored nothing of that name. ColdStore list says what there is.")
        target = Path(note["folder"])
        if os.path.lexists(target):
            target = target.with_name(target.name + time.strftime(" back %Y-%m-%d %H.%M.%S"))
        if shutil.disk_usage(Path.home()).free < note["bytes"] * 1.1 + GB:
            raise Held("There is not enough room for it.")
        sums = json.loads(run("gh", "release", "download", note["tag"], "--repo", note["repo"], "--pattern", "files.json", "--output", "-"))
        part = target.with_name(target.name + ".part")
        part.mkdir(parents=True)
        try:
            compare(note["repo"], note["tag"], note["pieces"], sums, part)
            os.rename(part, target)
        except BaseException:
            shutil.rmtree(part, ignore_errors=True)
            raise
        return answer(f"It is back, every file compared: {target}")


if __name__ == "__main__":
    print(json.loads(ColdStoreAgent().perform(**json.loads(sys.argv[1] if len(sys.argv) > 1 else "{}")))["message"])
