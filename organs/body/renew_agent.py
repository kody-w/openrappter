"""Renew: newer agent files from the project's repository, in use at the next message. Nothing restarts, and it needs no model."""
import ast
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            self.name, self.metadata = name, metadata

__manifest__ = {
    "schema": "rapp-agent/1.0", "name": "@openrappter/renew", "version": "1.0.0", "display_name": "Renew",
    "description": "Takes newer agent files from the OpenRappter repository into the running copy, without a restart. Asks first, and can go back.",
    "author": "openrappter", "tags": ["update", "hotload", "agents"], "category": "devtools", "requires_env": [], "dependencies": ["@rapp/basic_agent"],
}

REPO, FOLDER = "kody-w/openrappter", "organs/body"
API = os.environ.get("OPENRAPPTER_RENEW_API", "https://api.github.com")  # Another address is for a test.
RAW = os.environ.get("OPENRAPPTER_RENEW_RAW", "https://raw.githubusercontent.com")
NAME = re.compile(r"[A-Za-z]\w*_agent\.py")
MOST = 1024 * 1024
# A run of its own, with the names an agent file imports: what does not load, or has no agent in it, is never put in place.
TRIAL = """
import json, os, sys, types
class BasicAgent:
    def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata
for name in ("agents", "agents.basic_agent", "basic_agent"):
    sys.modules[name] = types.ModuleType(name)
    sys.modules[name].BasicAgent = BasicAgent
module = sys.modules["trial"] = types.ModuleType("trial")
module.__file__ = os.path.abspath(sys.argv[1])
exec(compile(sys.stdin.buffer.read(), sys.argv[1], "exec"), module.__dict__)
found = [kind() for key, kind in list(vars(module).items()) if isinstance(kind, type) and kind.__module__ == "trial" and key != "BasicAgent" and callable(getattr(kind, "perform", None))]
print("\\n" + json.dumps(sorted(a.name for a in found if a.metadata["description"])), flush=True)
os._exit(0)
"""


def answer(message, status="success", **more):
    return json.dumps({"status": status, "message": message, **more}, ensure_ascii=False)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def blob(data):
    """Git's own name for these bytes: what the list of the commit says a file is."""
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def fetch(url, accept="*/*"):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "openrappter", "Accept": accept}), timeout=20) as r:
        data = r.read(MOST + 1)
    if len(data) > MOST:
        raise ValueError("a file there is larger than an agent file may be")
    return data


def put(path, data):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, part = tempfile.mkstemp(dir=path.parent, prefix=".part-")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        for left in range(20, -1, -1):  # On Windows a file cannot be replaced while somebody reads it.
            try:
                os.replace(part, path)
                break
            except PermissionError:
                if not left:
                    raise
                time.sleep(0.05)
    finally:
        if os.path.exists(part):
            os.unlink(part)


def trial(name, data):
    """The agents in it, or why it cannot be used."""
    try:
        ast.parse(data)
        env = {k: v for k, v in os.environ.items() if k != "OPENRAPPTER_TOKEN"}
        with tempfile.TemporaryDirectory() as empty:
            r = subprocess.run([sys.executable, "-c", TRIAL, name], input=data, capture_output=True, timeout=20, cwd=empty, env=env)
        if r.returncode:
            return [], (r.stderr.decode("utf-8", "replace").strip().splitlines() or ["it stopped"])[-1]
        found = json.loads(r.stdout.decode("utf-8").strip().splitlines()[-1])
        return found, "" if found else "there is no agent in it"
    except (SyntaxError, ValueError, IndexError) as e:
        return [], f"it cannot be read ({e})"
    except subprocess.TimeoutExpired:
        return [], "it did not load within 20 seconds"


class Body:
    """The folder that OpenRappter reads anew for every message, and its two notes: what was laid down, and what came in here since."""
    def __init__(self):
        home = Path(os.environ["AGENTS_PATH"]).parent if os.environ.get("AGENTS_PATH") else Path(os.environ.get("OPENRAPPTER_HOME") or Path.home() / ".openrappter")
        self.dir = home / "body"
        self.laid = json.loads((self.dir / "laid.json").read_text(encoding="utf-8"))
        try:
            self.fresh = json.loads((self.dir / "fresh.json").read_text(encoding="utf-8"))
        except FileNotFoundError:
            self.fresh = {}

    def has(self, name):
        try:
            return (self.dir / name).read_bytes()
        except FileNotFoundError:
            return None

    def note(self):
        # fresh.json first: cut off in between, a file counts as changed here and stays, which loses nothing.
        put(self.dir / "fresh.json", (json.dumps(self.fresh, indent=2) + "\n").encode())
        put(self.dir / "laid.json", (json.dumps(self.laid, indent=2) + "\n").encode())

    def news(self):
        """-> (commit, {name: git's name for the newer bytes}, [names that were changed or taken out here])"""
        commit = fetch(f"{API}/repos/{REPO}/commits/main", "application/vnd.github.sha").decode().strip()
        if not re.fullmatch(r"[0-9a-f]{40}", commit):
            raise ValueError("the repository did not say what its newest commit is")
        out, own = {}, []
        for f in json.loads(fetch(f"{API}/repos/{REPO}/contents/{FOLDER}?ref={commit}")):
            name = f["name"]
            if f["type"] != "file" or not NAME.fullmatch(name):
                continue
            here = self.has(name)
            if here is not None and blob(here) == f["sha"] or f["sha"] in self.fresh.get(name, {}).get("refused", []):
                continue
            if name in self.laid and (here is None or sha(here) != self.laid[name]) or name not in self.laid and here is not None:
                own.append(name)
            else:
                out[name] = f["sha"]
        return commit, out, own


def called(names):
    return ", ".join(sorted(n[:-9].replace("_", " ") for n in names))


class RenewAgent(BasicAgent):
    def __init__(self):
        self.name = "Renew"
        self.metadata = {"name": self.name, "description": "Newer versions of the agent files that came with OpenRappter, from its repository, used from the next message on without a restart. "
                         "look says what is out, take puts it in, back returns to the versions from before. Files the person changed stay. A whole new build of OpenRappter is Update's work.",
                         "asks_first": ["take", "back"], "takes_seconds": 300,
                         "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["look", "take", "back"], "description": "look changes nothing"},
                                        "approved": {"type": "string", "description": "The code from the first call, only after the person said yes."}}, "required": []}}
        super().__init__(self.name, self.metadata)

    def perform(self, action="look", approved="", **kwargs):
        if os.environ.get("OPENRAPPTER_FOR_MEMBER") == "1" and action != "look":
            return answer("This computer renews its own agents. Another one cannot ask for it.", "error")
        try:
            body = Body()
        except (OSError, ValueError):
            return answer("I cannot read which agent files came with OpenRappter here, so I leave them all as they are.", "error")
        if action == "back":
            return self.back(body, approved)
        try:
            commit, out, own = body.news()
        except (OSError, ValueError, KeyError, TypeError) as e:
            return answer(f"I could not look in the repository: {e}. Nothing changed.", "error")
        stays = f" Changed or taken out here, so left alone: {called(own)}." if own else ""
        if not out:
            return answer("The agent files are the newest." + stays, out=[])
        code = sha(json.dumps(out, sort_keys=True).encode())[:16]
        if action != "take":
            return answer(f"Newer in the repository: {called(out)}. No restart is needed: Renew take.{stays}", out=sorted(out), code=code, commit=commit)
        if approved != code:
            return self.ask(f"Take newer versions of {len(out)} agent file{'s' if len(out) > 1 else ''}?",
                            f"{called(out)}, from {REPO} at {commit[:8]}. Each is tried first. No restart: the next message uses them, and Renew back returns to these.{stays}", code)
        return self.take(body, commit, out)

    def ask(self, title, detail, code):
        if os.environ.get("OPENRAPPTER_ASKS") != "1":
            return answer(f"{title}\n{detail}\nNothing is done: only OpenRappter can ask the person without the model answering for them.", "error")
        return answer(f"{title}\n{detail}\nNothing is done yet.", "asks", title=title, detail=detail, approved=code)

    def take(self, body, commit, out):
        took, left = [], []
        for name, want in sorted(out.items()):
            try:
                data = fetch(f"{RAW}/{REPO}/{commit}/{FOLDER}/{name}")
            except (OSError, ValueError) as e:
                left.append(f"{called([name])}: {e}")
                continue
            if blob(data) != want:
                left.append(f"{called([name])}: what arrived is not what the repository lists")
                continue
            old, (found, wrong) = body.has(name), trial(name, data)
            if not wrong and old is not None and not set(trial(name, old)[0]) <= set(found):
                wrong = "an agent that is in use here is missing from it"
            if wrong:
                left.append(f"{called([name])}: {wrong}")
                continue
            if old is not None and sha(old) != body.laid.get(name):  # Somebody worked on it in these seconds.
                left.append(f"{called([name])}: it was changed here just now")
                continue
            about = body.fresh.setdefault(name, {})
            # Those that it takes the place of: a restart must not lay one of them down again (typescript/src/agents/body.ts).
            about["over"] = [*about.get("over", []), *([sha(old)] if old is not None else [])][-50:]
            if old is not None:
                put(body.dir / "before" / name, old)
            about["back"] = old is not None
            body.laid[name] = sha(data)
            put(body.dir / name, data)
            body.note()
            took.append(name)
        said = (f"In use from the next message on, without a restart: {called(took)} (from {commit[:8]}). Renew back returns to the versions from before." if took else "Nothing was put in.") \
            + ("\nLeft as they were:\n- " + "\n- ".join(left) if left else "")
        return answer(said, "success" if took else "error", took=took, left=len(left))

    def back(self, body, approved):
        can = {n: sha(old) for n, about in body.fresh.items() if about.get("back") and (body.has(n) is not None) and sha(body.has(n)) == body.laid.get(n)
               for old in [self.kept(body, n)] if old is not None}
        if not can:
            return answer("There is no version from before to go back to.")
        code = sha(json.dumps([can, {n: body.laid[n] for n in can}], sort_keys=True).encode())[:16]
        if approved != code:
            return self.ask(f"Go back to the earlier version of {len(can)} agent file{'s' if len(can) > 1 else ''}?", f"{called(can)}. The newer ones are not offered again; later ones are.", code)
        for name in can:
            old, now, about = self.kept(body, name), body.has(name), body.fresh[name]
            about["refused"] = [*about.get("refused", []), blob(now)][-50:]
            about["back"], about["over"] = False, [h for h in about.get("over", []) if h != sha(old)]
            body.laid[name] = sha(old)
            put(body.dir / name, old)
            body.note()
        return answer(f"Back to the versions from before, from the next message on: {called(can)}.")

    def kept(self, body, name):
        try:
            return (body.dir / "before" / name).read_bytes()
        except FileNotFoundError:
            return None


if __name__ == "__main__":
    print(RenewAgent().perform(*sys.argv[1:2]))
