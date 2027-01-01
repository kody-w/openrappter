"""Renew: newer agent files from the project's repository, in use at the next message. Nothing restarts, and it needs no model."""
import ast
import hashlib
import http.client
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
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
def address(key, real):
    """Another address is for a test, and only on this computer: the card names the repository."""
    other = os.environ.get(key, "")
    return other if re.fullmatch(r"http://127\.0\.0\.1:\d+", other) else real


API, RAW = address("OPENRAPPTER_RENEW_API", "https://api.github.com"), address("OPENRAPPTER_RENEW_RAW", "https://raw.githubusercontent.com")
NAME = re.compile(r"[A-Za-z]\w*_agent\.py")
MOST = 1024 * 1024
TROUBLE = (OSError, ValueError, KeyError, TypeError, http.client.HTTPException)  # No network, a line cut off, or an answer that is none.
# A run of its own, with the names an agent file imports, and the rules of python-host.ts (load) and BasicAgent.ts (unfit): what
# OpenRappter would set aside is never put in place. Renew itself also has to answer, or nothing could go back any more.
TRIAL = """
import inspect, json, os, re, sys, types
class BasicAgent:
    def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata
for name in ("agents", "agents.basic_agent", "basic_agent"):
    sys.modules[name] = types.ModuleType(name)
    sys.modules[name].BasicAgent = BasicAgent
module = sys.modules["trial"] = types.ModuleType("trial")
module.__file__ = os.path.abspath(sys.argv[1])
exec(compile(sys.stdin.buffer.read(), sys.argv[1], "exec"), module.__dict__)
found = {}
for key, kind in list(vars(module).items()):
    if not (isinstance(kind, type) and kind.__module__ == "trial" and callable(getattr(kind, "perform", None))) or key.startswith("_") or key == "BasicAgent" or inspect.isabstract(kind): continue
    agent = kind()
    name, about = str(getattr(agent, "name", key)), agent.metadata
    if name in found and type(found[name]) is not kind: sys.exit("two agents in it are called " + name)
    if not isinstance(about, dict) or not all(re.fullmatch("[A-Za-z0-9_-]{1,64}", str(n)) for n in (name, about.get("name"))): sys.exit("its name is not one word of letters and digits")
    if not isinstance(about.get("description"), str) or not about["description"].strip(): sys.exit("it does not say what it does (description)")
    takes = about.get("parameters")
    if takes is not None and (not isinstance(takes, dict) or takes and takes.get("type") != "object"): sys.exit("its parameters are not an object schema")
    json.dumps(about)
    found[name] = agent
if "Renew" in found:
    os.makedirs("body")
    with open("body/laid.json", "w") as f: f.write("{}")
    os.environ["AGENTS_PATH"] = os.path.abspath("agents")
    if json.loads(found["Renew"].perform(action="back"))["status"] != "success" or not {"take", "back"} <= set(found["Renew"].metadata["asks_first"]): sys.exit("it could not go back")
print("\\n" + json.dumps({n: a.metadata.get("asks_first") if isinstance(a.metadata.get("asks_first"), list) else [] for n, a in found.items()}), flush=True)
os._exit(0)
"""


def answer(message, status="success", **more):
    return json.dumps({"status": status, "message": message, **more}, ensure_ascii=False)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def blob(data):
    """Git's own name for these bytes: what the list of the commit says a file is. Git for Windows can have written the line ends its own way."""
    data = data.replace(b"\r\n", b"\n")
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
    """The agents in it, each with what it asks the person about first, or why it cannot be used."""
    try:
        ast.parse(data)
        env = {k: v for k, v in os.environ.items() if k != "OPENRAPPTER_TOKEN"}
        with tempfile.TemporaryDirectory() as empty:
            r = subprocess.run([sys.executable, "-c", TRIAL, name], input=data, capture_output=True, timeout=20, cwd=empty, env=env)
        if r.returncode:
            return {}, (r.stderr.decode("utf-8", "replace").strip().splitlines() or ["it stopped"])[-1]
        found = json.loads(r.stdout.decode("utf-8").strip().splitlines()[-1])
        return found, "" if found else "there is no agent in it"
    except (SyntaxError, ValueError, IndexError) as e:
        return {}, f"it cannot be read ({e})"
    except subprocess.TimeoutExpired:
        return {}, "it did not load within 20 seconds"


def asks(data):
    """What a file says its agents ask the person about first. Only read, never run. None: it cannot be read."""
    try:
        nodes = [(k, v) for d in ast.walk(ast.parse(data)) if isinstance(d, ast.Dict) for k, v in zip(d.keys, d.values)]
    except (SyntaxError, ValueError):
        return None
    return {one.value for k, v in nodes if isinstance(k, ast.Constant) and k.value == "asks_first" and isinstance(v, (ast.List, ast.Tuple)) for one in v.elts if isinstance(one, ast.Constant)}


def kinds(data):
    """The agents that a file shows, by their classes. Only read, never run."""
    try:
        return {c.name for c in ast.parse(data).body if isinstance(c, ast.ClassDef) and c.name != "BasicAgent" and c.name[0] != "_"}
    except (SyntaxError, ValueError):
        return set()


class Body:
    """The folder that OpenRappter reads anew for every message, and its two notes: laid.json says what was laid down, fresh.json what came in here
    since. For each file that is `from`, the commit it came from; `put`, the last bytes meant for it; `mine`, all that Renew put there; `refused` and `left`, what the person went
    back from, as git and as sha256 name it; and `back`, whether there is something to go back to."""
    def __init__(self):
        home = Path(os.environ["AGENTS_PATH"]).parent if os.environ.get("AGENTS_PATH") else Path(os.environ.get("OPENRAPPTER_HOME") or Path.home() / ".openrappter")
        self.dir = home / "body"
        self.got, self.less, self.more = {}, [], []
        self.laid, self.fresh = self.read("laid.json"), self.read("fresh.json", {})

    def read(self, note, none=None):
        try:
            return json.loads((self.dir / note).read_text(encoding="utf-8"))
        except FileNotFoundError:
            if none is None:
                raise
            return none

    def has(self, name):
        try:
            return (self.dir / name).read_bytes()
        except FileNotFoundError:
            return None

    def ours(self, name, here):
        """As it was laid down or put in, and so not the person's work. Cut off between file and note, `put` still knows it."""
        return here is not None and sha(here) in (self.laid.get(name), self.fresh.get(name, {}).get("put"))

    def note(self, file, name, value):
        # Read anew: a start of OpenRappter can have laid down another file meanwhile.
        notes = self.read(file, {})
        notes[name] = value
        if value is None:
            del notes[name]
        put(self.dir / file, (json.dumps(notes, indent=2) + "\n").encode())
        setattr(self, file[:-5], notes)

    def set(self, name, was, data, about):
        """Puts these bytes in place of `was`, or takes the file out, unless somebody worked on it meanwhile."""
        self.note("fresh.json", name, {**self.fresh.get(name, {}), **about, "put": sha(data) if data is not None else None})
        if self.has(name) != was:
            return False
        if data is None:
            (self.dir / name).unlink()
        else:
            put(self.dir / name, data)
        self.note("laid.json", name, sha(data) if data is not None else None)
        return True

    def newest(self):
        """The newest commit of the main branch whose tests are green, or None when this build holds it already."""
        runs = json.loads(fetch(f"{API}/repos/{REPO}/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1"))["workflow_runs"]
        commit = runs[0]["head_sha"] if runs else ""
        if not re.fullmatch(r"[0-9a-f]{40}", commit):
            raise ValueError("the repository names no commit whose tests are green")
        build = os.environ.get("OPENRAPPTER_BUILD", "")
        if not re.fullmatch(r"[0-9a-f]{8,40}|v[\w.+-]+", build):
            raise ValueError("I cannot tell which build of OpenRappter this is, and so not what is newer")
        # Newer than this build, and not older than what came in here already: a run that is started again is not green for a while.
        if self.stands(build, commit) != "ahead":
            return None
        since = {about["from"] for about in self.fresh.values() if about.get("from")} - {commit}
        return commit if all(self.stands(one, commit) == "ahead" for one in since) else None

    def stands(self, one, commit):
        try:  # The second page leaves out the files, which can be many.
            said = json.loads(fetch(f"{API}/repos/{REPO}/compare/{one}...{commit}?per_page=1&page=2"))["status"]
        except urllib.error.HTTPError as e:
            raise ValueError("this build is not one of the repository's, so I cannot tell what is newer" if e.code == 404 else str(e)) from e
        if said == "diverged":
            raise ValueError("this build has commits of its own, so I cannot tell what is newer")
        return said

    def bytes(self, name, commit, want):
        if name not in self.got:
            data = fetch(f"{RAW}/{REPO}/{commit}/{FOLDER}/{name}")
            if blob(data) != want:
                raise ValueError("what arrived is not what the repository lists")
            self.got[name] = data
        return self.got[name]

    def news(self):
        """-> (commit, {name: git's name for the newer bytes}, [names that were changed or taken out here])"""
        commit = self.newest()
        if not commit:
            return "", {}, []
        out, own = {}, []
        for f in json.loads(fetch(f"{API}/repos/{REPO}/contents/{FOLDER}?ref={commit}")):
            name = f["name"]
            if f["type"] != "file" or not NAME.fullmatch(name):
                continue
            here = self.has(name)
            if here is not None and blob(here) == f["sha"] or f["sha"] in self.fresh.get(name, {}).get("refused", []):
                continue
            if (here is not None or name in self.laid) and not self.ours(name, here):
                own.append(name)
            else:
                out[name] = f["sha"]
        for name, want in out.items():
            try:
                here, there = self.has(name), self.bytes(name, commit, want)
                old, now = asks(here or b""), asks(there)
            except TROUBLE:
                continue  # Taking it says why.
            if old and now is not None and old - now:
                self.less.append(name)
            if here is not None and kinds(there) - kinds(here):
                self.more.append(name)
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
        if action != "look" and os.environ.get("OPENRAPPTER_ASKS") != "1":  # Before any code is compared: a model has read it.
            return answer("Nothing is done: only OpenRappter can ask the person without the model answering for them.", "error")
        try:
            body = Body()
        except (OSError, ValueError):
            return answer("I cannot read which agent files came with OpenRappter here, so I leave them all as they are.", "error")
        if action == "back":
            return self.back(body, approved)
        try:
            commit, out, own = body.news()
        except TROUBLE as e:
            return answer(f"I could not look in the repository: {e}. Nothing changed.", "error")
        stays = f" Changed or taken out here, so left alone: {called(own)}." if own else ""
        if not out:
            return answer("The agent files are the newest." + stays, out=[])
        code = sha(json.dumps(out, sort_keys=True).encode())[:16]
        new = [n for n in out if body.has(n) is None]
        marks = (f" New: {called(new)}." if new else "") + (f" With another agent in it: {called(body.more)}." if body.more else "") \
            + (f" With a shorter list of what it asks you first: {called(body.less)}." if body.less else "")
        if action != "take":
            return answer(f"Newer in the repository: {called(out)}.{marks} No restart is needed: Renew take.{stays}", out=sorted(out), marks=marks.strip(),
                          **({"code": code} if os.environ.get("OPENRAPPTER_ASKS") == "1" else {}))
        if approved != code:
            return self.ask(f"Take newer versions of {len(out)} agent file{'s' if len(out) > 1 else ''}?",
                            f"{called(out)}, from the main branch of {REPO}, where its tests are green.{marks} Each is tried first. No restart: the next message uses them, and Renew back returns to those from before.{stays}", code)
        # Without a person's yes to this very set (typescript/src/update/renew.ts), what is new or asks less waits for one.
        return self.take(body, commit, out, {*new, *body.less, *body.more} if kwargs.get("careful") else None)

    def ask(self, title, detail, code):
        return answer(f"{title}\n{detail}\nNothing is done yet.", "asks", title=title, detail=detail, approved=code)

    def take(self, body, commit, out, wait=None):
        took, left, waits = [], [], sorted(wait or ())
        for name, want in sorted(out.items()):
            if name in waits:
                continue
            try:
                data = body.bytes(name, commit, want)
            except TROUBLE as e:
                left.append(f"{called([name])}: {e}")
                continue
            old = body.has(name)
            if old is not None and blob(old) == want:  # Another take was faster, and keeps what was there before it.
                continue
            found, wrong = trial(name, data)
            had = trial(name, old)[0] if old is not None and not wrong else {}
            if not had.keys() <= found.keys():
                wrong = "an agent that is in use here is missing from it"
            elif name not in body.less and any(set(had[n]) - set(found[n]) for n in had):
                wrong = "it would ask you about less before it acts, and the file does not show that"
            elif not wrong and wait is not None and found.keys() - had.keys():
                waits.append(name)  # Another agent in a file that is known is a new agent, too.
                continue
            if wrong:
                left.append(f"{called([name])}: {wrong}")
                continue
            about = body.fresh.get(name, {})
            if about.get("back") and old is not None and sha(old) in about.get("mine", []):
                pass  # The way back leads to what was there before Renew, not to one of its own that may be as bad.
            elif old is not None:
                put(body.dir / "before" / name, old)
            else:
                (body.dir / "before" / name).unlink(missing_ok=True)
            if not body.set(name, old, data, {"from": commit, "back": True, "mine": [*about.get("mine", []), sha(data)][-50:]}):  # The trial takes seconds, and the person can work on it meanwhile.
                left.append(f"{called([name])}: it was changed here just now")
                continue
            took.append(name)
        said = (f"In use from the next message on, without a restart: {called(took)} (from {commit[:8]}). Renew back returns to the versions from before." if took else "Nothing was put in." if left or waits else "These are in use here already.") \
            + ("\nLeft as they were:\n- " + "\n- ".join(left) if left else "")
        return answer(said, "success" if took or not left else "error", took=took, left=len(left), waits=waits)

    def back(self, body, approved):
        can = {}
        for name, about in body.fresh.items():
            here, old = body.has(name), self.kept(body, name)
            # Only what still is as it came in, or a way back that was cut off: what a build brought since is not Renew's to undo.
            if about.get("back") and here is not None and here != old and sha(here) in [*about.get("mine", []), *about.get("left", [])]:
                can[name] = (here, old)
        if not can:
            return answer("There is no version from before to go back to.")
        new = [n for n, (_, old) in can.items() if old is None]
        code = sha(json.dumps({n: [sha(here), old and sha(old)] for n, (here, old) in can.items()}, sort_keys=True).encode())[:16]
        if approved != code:
            return self.ask(f"Go back to the earlier version of {len(can)} agent file{'s' if len(can) > 1 else ''}?",
                            f"{called(can)}. {f'New, and so taken out: {called(new)}. ' if new else ''}The newer ones are not offered again; later ones are.", code)
        done = []
        for name, (here, old) in can.items():
            about = body.fresh[name]
            refused = {"refused": [*about.get("refused", []), blob(here)][-50:], "left": [*about.get("left", []), sha(here)][-50:]}
            if body.set(name, here, old, refused):
                body.note("fresh.json", name, {**body.fresh[name], "back": False})
                done.append(name)
        return answer(f"Back to the versions from before, from the next message on: {called(done)}." if done else "They were changed here just now, so I left them.")

    def kept(self, body, name):
        try:
            return (body.dir / "before" / name).read_bytes()
        except FileNotFoundError:
            return None


if __name__ == "__main__":
    print(RenewAgent().perform(*sys.argv[1:2]))
