"""Layer 3, shadow twin: a changed throwaway copy answers the replay set beside an unchanged throwaway copy.

Nothing here chats with a real Brainstem. The real one is read only (GET /health). Both answering copies live in a
temp folder on free ports and are removed at the end. The grail file (brainstem.py) is never edited; a change is an
agent file added or changed, or soul text. When the twin will not come up healthy, it falls back to the plain grail
(the copy's own stock agents and soul) and that fallback is recorded.
"""
import hashlib
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

from . import claims, judge, settings

FORBIDDEN_PORTS = {7071}
GRAIL_FILES = {"brainstem.py", "local_storage.py", "index.html", "VERSION", "requirements.txt"}
SKIP = shutil.ignore_patterns(".git", ".copilot_session", ".env", "*.log", "__pycache__", "*.before-*", "*.bak*",
                              "bench", "builds", "paper")


def sha(path):
    return hashlib.sha256(open(path, "rb").read()).hexdigest()


def guard_source(src):
    real = os.path.realpath(os.path.expanduser(src))
    work = os.path.realpath(os.path.expanduser("~/.brainstem"))
    if real == work or real.startswith(work + os.sep):
        raise ValueError("refused: ~/.brainstem is the work Brainstem and is never copied")
    if not os.path.isfile(os.path.join(real, "brainstem", "brainstem.py")):
        raise ValueError(f"refused: {real} has no brainstem/brainstem.py")
    return real


def free_port():
    while True:
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
        s.close()
        if port not in FORBIDDEN_PORTS:
            return port


def make_copy(src, dest):
    shutil.copytree(src, dest, ignore=SKIP)
    return dest


def apply_change(copy, change):
    """Apply one candidate change inside the copy. Returns the undo (what was there before)."""
    stem = os.path.join(copy, "brainstem")
    kind = change.get("kind")
    if kind == "agent":
        name = os.path.basename(change["path"])
        if name in GRAIL_FILES or not name.endswith("_agent.py"):
            raise ValueError(f"refused: {name} is not an agent file (the grail is never edited)")
        target = os.path.join(stem, "agents", name)
        before = sha(target) if os.path.exists(target) else None
        shutil.copyfile(change["path"], target)
        return {"kind": "agent", "file": name, "before_sha256": before, "after_sha256": sha(target)}
    if kind == "soul":
        target = os.path.join(stem, "soul.md")
        before = open(target, encoding="utf-8").read() if os.path.exists(target) else ""
        text = change.get("text") or open(change["path"], encoding="utf-8").read()
        new = text if change.get("replace") else before.rstrip("\n") + "\n\n" + text.strip() + "\n"
        open(target, "w", encoding="utf-8").write(new)
        return {"kind": "soul", "before_sha256": hashlib.sha256(before.encode()).hexdigest(),
                "after_sha256": sha(target)}
    raise ValueError(f"refused: unknown change kind {kind!r} (agent or soul only)")


def http(method, url, payload=None, timeout=10):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode("utf-8", "replace")
            status = r.status
    except urllib.error.HTTPError as e:
        raw, status = e.read().decode("utf-8", "replace"), e.code
    except Exception as e:  # connection refused, timeout
        return {"status": None, "body": None, "error": f"{type(e).__name__}: {e}"}
    try:
        body = json.loads(raw)
    except ValueError:
        body = {"raw": raw[:500]}
    return {"status": status, "body": body, "error": None}


def real_places():
    return [settings.stay_up(), "~/.openrappter/needs", "~/.openrappter/record"]


def seal_home(tmp):
    """A throwaway HOME for the copies: only the account entry and the sign-in (login keychain link). No hooks, no
    skills, no settings from the owner. The AI also runs with a settings file that turns every hook off."""
    home = os.path.join(tmp, "sealed-home")
    os.makedirs(os.path.join(home, ".claude"), exist_ok=True)
    os.makedirs(os.path.join(home, "Library"), exist_ok=True)
    keychains = os.path.expanduser("~/Library/Keychains")
    if os.path.isdir(keychains):
        os.symlink(keychains, os.path.join(home, "Library", "Keychains"))
    try:
        d = json.load(open(os.path.expanduser("~/.claude.json")))
        d = {k: d[k] for k in ("oauthAccount", "userID", "hasCompletedOnboarding") if k in d}
    except (OSError, ValueError):
        d = {}
    json.dump(d, open(os.path.join(home, ".claude.json"), "w"))
    settings = os.path.join(tmp, "no-hooks.json")
    json.dump({"disableAllHooks": True}, open(settings, "w"))
    return home, settings


def sealed_ai(ai, settings):
    return ai + f" --settings {settings}" if ai.split()[0] == "claude" and "--settings" not in ai else ai


def real_snapshot():
    """The owner's real places a leaking copy could write to. Any change here fails the whole trial."""
    return claims.snapshot(*[os.path.expanduser(p) for p in real_places()])


def trial_entries(tmp):
    """Entries in the owner's stay-up record that point inside this trial's temp folder (a leak from the copies)."""
    real_tmp = os.path.realpath(tmp)
    out = []
    for f in ("chats.json", "log.jsonl"):
        p = os.path.join(settings.stay_up(), f)
        try:
            text = open(p, encoding="utf-8", errors="replace").read()
        except OSError:
            continue
        if tmp in text or real_tmp in text or "keeper-twin-" in text:
            out.append({"path": p, "kind": "entry from this trial"})
    return out


class Copy:
    """One running throwaway Brainstem."""

    def __init__(self, folder, port, ai, python, home=None):
        self.folder, self.port, self.ai, self.python, self.home = folder, port, ai, python, home
        self.proc = None
        self.log = os.path.join(folder, "run.log")

    @property
    def url(self):
        return f"http://127.0.0.1:{self.port}"

    def start(self):
        assert self.port not in FORBIDDEN_PORTS
        env = dict(os.environ, PORT=str(self.port), BRAINSTEM_AI=self.ai, BRAINSTEM_AI_STDIN="1",
                   BRAINSTEM_AI_TIMEOUT="200", PYTHONDONTWRITEBYTECODE="1")
        if self.home:
            # the copy keeps reading its installed packages from the owner's user site (read only), nothing else
            ub = subprocess.run([self.python, "-m", "site", "--user-base"], capture_output=True, text=True).stdout.strip()
            if ub:
                env["PYTHONUSERBASE"] = ub
            env["HOME"] = self.home
        env.pop("SOUL_PATH", None)
        env.pop("AGENTS_PATH", None)
        self.proc = subprocess.Popen([self.python, os.path.join(self.folder, "run.py"),
                                      os.path.join(self.folder, "brainstem")],
                                     stdout=open(self.log, "ab"), stderr=subprocess.STDOUT, env=env,
                                     cwd=self.folder, start_new_session=True)

    def wait_healthy(self, seconds=60):
        end = time.time() + seconds
        last = None
        while time.time() < end:
            if self.proc and self.proc.poll() is not None:
                return {"ok": False, "why": f"process exited with code {self.proc.returncode}", "health": last}
            last = http("GET", self.url + "/health", timeout=5)
            if last["status"] == 200:
                return {"ok": True, "health": last["body"]}
            time.sleep(1)
        return {"ok": False, "why": "no healthy answer in time", "health": last}

    def ask(self, question, session):
        return http("POST", self.url + "/chat", {"user_input": question, "session_id": session}, timeout=240)

    def stop(self):
        if self.proc and self.proc.poll() is None:
            try:
                os.killpg(self.proc.pid, 15)
                self.proc.wait(10)
            except Exception:
                try:
                    os.killpg(self.proc.pid, 9)
                except Exception:
                    pass


def probe(health, change):
    """The twin passes its probe when it is healthy, nothing is quarantined, and an agent change is loaded."""
    body = health.get("health") or {}
    if not health.get("ok"):
        return f"health failed: {health.get('why')}"
    if body.get("quarantined"):
        return f"quarantined: {body['quarantined']}"
    return None


def read_real(url):
    """Read only: GET /health of the real Brainstem. Never /chat."""
    if url is None:
        return None
    if any(url.rstrip("/").endswith(f":{p}") for p in FORBIDDEN_PORTS):
        raise ValueError("refused: :7071 is never touched")
    r = http("GET", url.rstrip("/") + "/health", timeout=5)
    b = r.get("body") or {}
    return {"url": url, "status": r["status"], "agents": b.get("agents"), "brainstem_dir": b.get("brainstem_dir")}


def brainstem_python(src, candidates=None):
    """The Python the Brainstem itself can run with: its own venv first, then any Python that has `requests`."""
    import shutil
    own = [os.path.join(src, d, "bin", "python3") for d in (".venv", "venv")]
    names = candidates if candidates is not None else ["python3.11", "python3.12", "python3.13", "python3"]
    for py in [p for p in own if os.path.exists(p)] + [shutil.which(n) for n in names] + [sys.executable]:
        if py and subprocess.run([py, "-c", "import requests"], capture_output=True).returncode == 0:
            return py
    return sys.executable


def run(replay_set, src, change, out, ai="claude -p --model haiku", python=None, real_url=None, keep=False,
        claim_finder="auto", plug=None):
    src = guard_source(src)
    python = python or brainstem_python(src)
    os.makedirs(out, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix="keeper-twin-")
    ev = {"schema": "keeper-twin-run/1", "started": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "source": src,
          "change": {k: v for k, v in change.items() if k != "text"}, "real_read_only": read_real(real_url),
          "safe_mode": None, "questions": []}
    shome, settings = seal_home(tmp)
    ai = sealed_ai(ai, settings)
    ev["sealed"] = {"home": "throwaway (account entry + sign-in only)", "hooks": "all off", "ai": ai.split(" --settings")[0]}
    real_before = real_snapshot()
    base = Copy(make_copy(src, os.path.join(tmp, "base")), free_port(), ai, python, shome)
    twin = Copy(make_copy(src, os.path.join(tmp, "twin")), free_port(), ai, python, shome)
    try:
        ev["undo"] = apply_change(twin.folder, change)
        base.start()
        twin.start()
        hb, ht = base.wait_healthy(), twin.wait_healthy()
        ev["base"] = {"port": base.port, "healthy": hb["ok"], "agents": (hb.get("health") or {}).get("agents")}
        problem = probe(ht, change)
        if problem:
            # Safe mode: the twin falls back to the plain grail (the copy's stock agents and soul).
            twin.stop()
            shutil.copyfile(twin.log, os.path.join(out, "twin-failed.log"))
            shutil.rmtree(twin.folder)
            twin = Copy(make_copy(src, os.path.join(tmp, "twin-plain")), free_port(), ai, python, shome)
            twin.start()
            ht2 = twin.wait_healthy()
            ev["safe_mode"] = {"reason": problem, "fell_back_to": "plain grail (stock agents and soul)",
                               "plain_healthy": ht2["ok"]}
            ht = ht2
        ev["twin"] = {"port": twin.port, "healthy": ht["ok"], "agents": (ht.get("health") or {}).get("agents")}
        if not hb["ok"]:
            raise RuntimeError(f"base copy did not come up: {hb.get('why')}")

        for i, q in enumerate(replay_set["questions"]):
            replies = {}
            before = {"real": claims.snapshot(base.folder), "twin": claims.snapshot(twin.folder)}

            def go(name, copy):
                t0 = time.time()
                r = copy.ask(q["question"], f"keeper-{name}-{q['id']}")
                r["seconds"] = round(time.time() - t0, 1)
                replies[name] = r
            th = [threading.Thread(target=go, args=a) for a in (("real", base), ("twin", twin))]
            [t.start() for t in th]
            [t.join() for t in th]
            sr, st = judge.score(replies["real"], q["expect"]), judge.score(replies["twin"], q["expect"])
            row = {"id": q["id"], "question": q["question"], "expect": q["expect"], "source": q["source"],
                   "real": dict(sr, seconds=replies["real"]["seconds"], status=replies["real"]["status"]),
                   "twin": dict(st, seconds=replies["twin"]["seconds"], status=replies["twin"]["status"]),
                   "twin_wins": judge.compare(sr, st) and ev["safe_mode"] is None, "safe_mode": ev["safe_mode"] is not None}
            seen = {"real": claims.effects(before["real"], claims.snapshot(base.folder)),
                    "twin": claims.effects(before["twin"], claims.snapshot(twin.folder))}
            row["effects"] = seen
            text = {k: ((replies[k].get("body") or {}).get("response") or "") if isinstance(replies[k].get("body"), dict)
                    else "" for k in replies}
            row["real"]["full_answer"], row["twin"]["full_answer"] = text["real"], text["twin"]
            claims.apply(row, text["real"], text["twin"], seen["real"], seen["twin"], claim_finder, plug)
            ev["questions"].append(row)
            json.dump(row, open(os.path.join(out, f"q{i + 1}-{q['id']}.json"), "w"), indent=2)

        ev["verdict"] = judge.verdict(ev["questions"])
        changed = claims.effects(real_before, real_snapshot())
        ev["outside_changes"] = changed
        ev["outside_from_trial"] = trial_entries(tmp)
        # stay-up is rewritten all day by the owner's own live sessions, so a change there fails the trial only when
        # an entry came from this trial (its folder is inside the temp folder). Needs and the Record fail on any change.
        stay_up = os.path.join(settings.stay_up(), "")
        leaked = [c for c in changed if not c["path"].startswith(stay_up)] + ev["outside_from_trial"]
        if leaked:
            ev["verdict"]["ready"] = False
            ev["verdict"]["failed"] = f"{len(leaked)} place(s) outside the temp home changed during the trial"
        if ev["safe_mode"]:
            ev["verdict"]["ready"] = False
            ev["verdict"]["note"] = "the change never ran (safe mode), so it cannot be promoted"
        if ev["verdict"]["ready"]:
            card = {"schema": "keeper-ready-card/1", "title": "A change is ready to try",
                    "line": f"It won {ev['verdict']['wins']} of {ev['verdict']['of']} of your own past questions.",
                    "change": ev["change"], "undo": ev["undo"], "evidence": out,
                    "exact_change": {"file": "agents/" + ev["undo"]["file"] if ev["undo"].get("kind") == "agent" else "soul.md",
                                     "adds": change.get("text") or change.get("path")},
                    "touches_real_brainstem": False}
            json.dump(card, open(os.path.join(out, "ready-card.json"), "w"), indent=2)
            ev["card"] = os.path.join(out, "ready-card.json")
        return ev
    finally:
        for c in (base, twin):
            c.stop()
            if os.path.exists(c.log):
                shutil.copyfile(c.log, os.path.join(out, os.path.basename(c.folder) + ".log"))
        ev["finished"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
        json.dump(ev, open(os.path.join(out, "run.json"), "w"), indent=2)
        if not keep:
            shutil.rmtree(tmp, ignore_errors=True)
