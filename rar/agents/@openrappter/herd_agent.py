"""herd_agent.py: the herdr digest. Every coding helper on this computer, seen and steered from OpenRappter.

One file. Drop it into a Brainstem (its agents/ folder, then ask it to set up; or ~/.openrappter/controllers/herd/,
then run it once with --setup, after which OpenRappter's controller shelf finds it):
it fetches herdr from scratch, checks it, starts its own server and its watcher, proves itself with its own tests,
and, in a controller folder, lays down the controller shape (controller.json, chain.jsonl, tests.json, proof/).
Everything it makes lives in .herd/ beside this file. Delete this file and herdr is disconnected: its server stops,
its open cards come down, and .herd/ is removed.

herdr (https://herdr.dev, Apache-2.0) runs Claude Code, Codex, Copilot CLI, Gemini CLI and about twenty others, each
in its own terminal, and knows whether each is working, done, idle, or blocked on a question. This one Brainstem
controller carries herdr (a pinned release, fetched once into this folder and checked against its fingerprint, never
patched) and runs it in its own session, apart from any herdr the person runs. OpenRappter itself is not changed:
it reaches this file only through its controller shelf, and deleting this folder disconnects herdr completely (the
watcher notices, stops this controller's herdr, and ends). See CONTROLLERS.md in OpenRappter.

Looking always runs. Changing things (start, tell, stop) only comes from the person's own words. A question a helper
asks (trust this folder? run this command?) becomes a card that shows the question and what it is about; only the
person answers it, and the key goes only if the helper is still waiting on that very question. Standard library only.
"""
import json
import os
import signal
import subprocess
import sys
import time
import hashlib
import platform as _platform

try:
    from agents.basic_agent import BasicAgent
except Exception:  # comes up alone, with nothing around it
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            pass

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/herd_agent",
    "version": "1.0.0",
    "display_name": "Herd",
    "description": "Every coding helper on this computer (Claude Code, Codex, Copilot CLI, Gemini and more), run, watched and steered from OpenRappter. A digest of herdr.",
    "author": "OpenRappter",
    "tags": ["digest", "herdr", "agents", "claude", "codex", "copilot"],
    "category": "core",
    "requires_env": [],
    "example_call": "Start Claude Code in ~/src/app and have it fix the failing test.",
    "digest": {"product": "herdr", "home": "https://herdr.dev", "license": "Apache-2.0", "session": "openrappter"},
}

# The herdr this digest carries. Never patched: move all three together, on purpose, then rerun the tests.
PIN = {
    "version": "0.9.5",
    "assets": {
        "linux-x86_64": "https://github.com/herdrdev/herdr/releases/download/v0.9.5/herdr-linux-x86_64",
        "linux-aarch64": "https://github.com/herdrdev/herdr/releases/download/v0.9.5/herdr-linux-aarch64",
        "macos-x86_64": "https://github.com/herdrdev/herdr/releases/download/v0.9.5/herdr-macos-x86_64",
        "macos-aarch64": "https://github.com/herdrdev/herdr/releases/download/v0.9.5/herdr-macos-aarch64",
        "windows-x86_64": "https://github.com/herdrdev/herdr/releases/download/v0.9.5/herdr-windows-x86_64.zip",
    },
    "sha256": {
        "linux-x86_64": "14d9e8bc8b4a9e0118d77c32266f76d461f09b40342eb23752960bd89f59929d",
        "linux-aarch64": "17d7536f2da50859523680ef279dffcac8e4a235f4e46fe8da6c2ec44141897c",
        "macos-x86_64": "5fb0a908ec7f6745e3e245738b06bfad56c46391c391ab3c0955fbead01f1369",
        "macos-aarch64": "fb77c2232a05a8035421382c894392f4174e4e38a18e48af3dd0290157c3a7e2",
        "windows-x86_64": "d2c6c9c971c43a0bfdde8c692a9a1a7a45c3e4807cd01ae45662b4734fac1cbf",
    },
}
SESSION = "openrappter"
CARD_PREFIX = "herd-"
KINDS = {"claude": "Claude Code", "codex": "Codex", "copilot": "Copilot CLI", "gemini": "Gemini CLI", "cursor": "Cursor",
         "opencode": "OpenCode", "amp": "Amp", "grok": "Grok", "devin": "Devin", "qwen": "Qwen Code", "kiro": "Kiro",
         "droid": "Droid", "pi": "Pi", "kimi": "Kimi", "kilo": "Kilo Code", "cline": "Cline"}
PROGRAMS = {"claude": "claude", "codex": "codex", "copilot": "copilot", "gemini": "gemini", "opencode": "opencode",
            "amp": "amp", "grok": "grok", "qwen": "qwen"}

HERE = os.path.dirname(os.path.abspath(__file__))
OWN = os.path.join(HERE, ".herd")          # everything this digest makes: herdr itself, its state, its logs
STATE = os.path.join(OWN, "state")


def alive(pid):
    """Is that process running? Never signals it (on Windows os.kill would end it)."""
    if not pid:
        return False
    if os.name == "nt":
        import ctypes
        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x1000, False, int(pid))  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        code = ctypes.c_ulong()
        ok = k.GetExitCodeProcess(h, ctypes.byref(code))
        k.CloseHandle(h)
        return bool(ok) and code.value == 259  # STILL_ACTIVE
    try:
        os.kill(int(pid), 0)
        return True
    except (OSError, ValueError):
        return False


def command_of(pid):
    """The command line a process was started with, to be sure it is ours before touching it."""
    try:
        if os.name == "nt":
            q = "(Get-CimInstance Win32_Process -Filter 'ProcessId=%d').CommandLine" % int(pid)
            out = subprocess.run(["powershell", "-NoProfile", "-Command", q], capture_output=True, text=True, timeout=20, stdin=subprocess.DEVNULL,
                                 creationflags=0x08000000)
        else:
            out = subprocess.run(["ps", "-p", str(int(pid)), "-o", "command="], capture_output=True, text=True, timeout=10, stdin=subprocess.DEVNULL)
        return out.stdout.strip()
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return ""


def ours(pid, *words):
    return alive(pid) and all(w in command_of(pid) for w in words)


def read_int(path):
    try:
        return int(open(path).read().strip())
    except (OSError, ValueError):
        return None


def sess_dir():
    """What belongs to the herdr session itself (one per computer, whichever copy of this file runs it): its server's
    pid, its nonce, and which file owns it."""
    return os.path.join(needs_dir(), ".herd-" + SESSION)


def sess_read(name):
    try:
        with open(os.path.join(sess_dir(), name), encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def sess_write(name, text):
    os.makedirs(sess_dir(), exist_ok=True)
    p = os.path.join(sess_dir(), name)
    with open(p + ".tmp", "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(p + ".tmp", p)


def nonce():
    """This session's current herdr server: every card and every press names it, so an answer meant for one server
    never presses a key on another (pane ids and question numbers start again with each server)."""
    return sess_read("server.nonce")


def canon(path):
    """One spelling per file: links followed, case folded where the computer ignores case."""
    return os.path.normcase(os.path.realpath(path)) if path else ""


def me():
    return canon(__file__)


def owner_conflict():
    """Another copy of this file, still there, already runs this session: this copy does not steer it."""
    owner = sess_read("owner")
    if owner and canon(owner) != me() and os.path.exists(owner):
        return "Another Herd already runs herdr here (%s). Use that one, or delete it to switch to this one." % owner
    return None


def o(word):
    """One of herdr's own options."""
    return "-" + "-" + word


def openrappter_home():
    return os.environ.get("OPENRAPPTER_HOME") or os.path.join(os.path.expanduser("~"), ".openrappter")


def needs_dir():
    return os.path.join(openrappter_home(), "needs")


def plat():
    s = sys.platform
    osn = "macos" if s == "darwin" else ("windows" if s.startswith("win") else "linux")
    arch = "aarch64" if _platform.machine().lower() in ("arm64", "aarch64") else "x86_64"
    return osn + "-" + arch


def own_bin():
    return os.path.join(OWN, "herdr", PIN["version"], "herdr.exe" if sys.platform.startswith("win") else "herdr")


def carry():
    """Fetch the carried herdr once into this folder, checked against its pinned fingerprint."""
    to = own_bin()
    if os.path.isfile(to):
        return to
    p = plat()
    url, want = PIN["assets"].get(p), PIN["sha256"].get(p)
    if not url:
        raise RuntimeError("herdr isn't made for this computer.")
    d = os.path.dirname(to)
    os.makedirs(d, exist_ok=True)
    part = os.path.join(d, ".download-%d" % os.getpid())
    ok = subprocess.run(["curl", "-fsSL", "-o", part, url], stdin=subprocess.DEVNULL, capture_output=True, timeout=300).returncode == 0
    got = hashlib.sha256(open(part, "rb").read()).hexdigest() if os.path.isfile(part) else ""
    if not ok or got != want:
        try:
            os.remove(part)
        except OSError:
            pass
        raise RuntimeError("I couldn't fetch herdr intact, so I left it alone. Try again later.")
    if url.endswith(".zip"):
        subprocess.run(["tar", "-xf", part, "-C", d], stdin=subprocess.DEVNULL, capture_output=True, timeout=120)
        os.remove(part)
        for root, _, files in os.walk(d):
            if "herdr.exe" in files and os.path.join(root, "herdr.exe") != to:
                os.replace(os.path.join(root, "herdr.exe"), to)
        if not os.path.isfile(to):
            raise RuntimeError("herdr wasn't in its zip.")
    else:
        os.chmod(part, 0o755)
        os.replace(part, to)
    return to


def herdr(args, timeout=30):
    """One herdr command in this digest's own session: its JSON result, or an error in plain words."""
    b = own_bin()
    if not os.path.isfile(b):
        raise RuntimeError("herdr isn't here yet.")
    try:
        out = subprocess.run([b, o("session"), SESSION] + args, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise RuntimeError("herdr took too long to answer.")
    for raw in (out.stdout, out.stderr):
        try:
            v = json.loads(raw.decode("utf-8", "replace").strip())
        except ValueError:
            continue
        if "error" in v:
            e = v["error"]
            raise RuntimeError("herdr isn't running." if e.get("code") == "server_not_running" else e.get("message", "herdr said no."))
        return v.get("result", {})
    raise RuntimeError("herdr gave no answer I could read.")


def read_text(who, extra):
    b = own_bin()
    if not os.path.isfile(b):
        return None
    try:
        out = subprocess.run([b, o("session"), SESSION, "agent", "read", who] + extra, stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
    except subprocess.TimeoutExpired:
        return None
    return out.stdout.decode("utf-8", "replace") if out.returncode == 0 else None


def agent_of(a):
    return {"kind": a.get("agent", ""), "name": a.get("name", ""), "status": a.get("agent_status", ""), "cwd": a.get("cwd", ""),
            "pane": a.get("pane_id", ""), "seq": int(a.get("state_change_seq") or 0)}


def listing():
    return [agent_of(a) for a in herdr(["agent", "list"], 10).get("agents", [])]


def get(who):
    return agent_of(herdr(["agent", "get", who], 10).get("agent", {}))


def label(kind):
    return KINDS.get(kind, kind or "A helper")


def short(cwd):
    home = os.path.expanduser("~")
    c = cwd[len("/private"):] if cwd.startswith("/private/") else cwd
    return "~" + c[len(home):] if home and c.startswith(home) else c


def describe(agents):
    if not agents:
        return "No helpers are running with me yet."
    state = {"working": "working", "blocked": "waiting on you", "done": "done", "idle": "ready"}
    each = ["%s in %s is %s%s" % (label(a["kind"]), short(a["cwd"]), state.get(a["status"], "running"), " (%s)" % a["name"] if a["name"] else "") for a in agents]
    waiting = any(a["status"] == "blocked" for a in agents)
    return "; ".join(each) + "." + (" I put a card up for each one waiting on you." if waiting else "")


def parse_dialog(screen):
    """The question at the bottom of a helper's screen, what it is about, and its numbered choices."""
    def clean(line):
        line = line.strip().strip("│┃|").strip()
        while line[:1] in ("❯", ">", "›", "●"):
            line = line[1:].strip()
        return line

    def choice(line):
        n, sep, rest = line.partition(". ")
        return (n, rest.strip()) if sep and len(n) == 1 and n.isdigit() and rest.strip() else None

    lines = [clean(l) for l in (screen or "").splitlines()]
    first = next((i for i, l in enumerate(lines) if choice(l)), None)
    if first is None:
        return None
    choices = []
    for l in lines[first:]:
        c = choice(l)
        if c:
            choices.append(c)
        elif l:
            break
    if len(choices) < 2:
        return None
    q = next((i for i in range(first - 1, -1, -1) if lines[i]), None)
    if q is None:
        return None
    border = lambda l: l[:1] in ("╭", "─", "━")
    top = next((i + 1 for i in range(q - 1, -1, -1) if border(lines[i])), max(0, q - 8))
    about = [l for l in lines[max(top, q - 8):q] if l and not all(ch in "─━╰╯╭╮" for ch in l)]
    return {"question": lines[q], "about": about, "choices": choices}


def card_id(a, n=None):
    return "%s%s-%s-%d" % (CARD_PREFIX, n if n is not None else nonce(), a["pane"].replace(":", "_"), a["seq"])


def offer(agents, read):
    """A card for each helper waiting on a question not shown yet; cards for questions gone meanwhile come down."""
    d = needs_dir()
    os.makedirs(d, exist_ok=True)
    made = 0
    open_ids = set()
    for a in agents:
        if a["status"] != "blocked":
            continue
        cid = card_id(a)
        open_ids.add(cid)
        if os.path.exists(os.path.join(d, cid + ".json")) or os.path.exists(os.path.join(d, "archive", cid + ".json")):
            continue
        dlg = parse_dialog(read(a))
        if not dlg:
            continue
        opts = [{"label": w, "action": "herd:key:%s:%s:%d:%s" % (nonce(), a["pane"], a["seq"], k)} for k, w in dlg["choices"]]
        opts.append({"label": "Not now", "action": "herd:no:"})
        card = {"id": cid, "title": "%s in %s asks: %s" % (label(a["kind"]), short(a["cwd"]), dlg["question"]), "opts": opts,
                "source": "openrappter-herd", "created": time.time()}
        if dlg["about"]:
            card["ctx"] = "\n".join(dlg["about"])
        tmp = os.path.join(d, "." + cid + ".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(card, f)
        os.replace(tmp, os.path.join(d, cid + ".json"))
        made += 1
    for n in os.listdir(d):
        if n.startswith(CARD_PREFIX) and n.endswith(".json") and not n.endswith(".answer.json"):
            cid = n[:-5]
            if cid not in open_ids and not os.path.exists(os.path.join(d, cid + ".answer.json")):
                withdraw(cid)
    return made


def withdraw(cid):
    """A card whose question is gone (answered in herdr, or its helper ended) comes down."""
    p = os.path.join(needs_dir(), cid + ".answer.json")
    with open(p + ".tmp", "w", encoding="utf-8") as f:
        json.dump({"id": cid, "label": "Answered elsewhere", "action": None, "answered": time.time(), "by": "herd"}, f)
    os.replace(p + ".tmp", p)


def press(action, card=None):
    """A person's press on a herd card. The key goes only for this digest's current herdr, for a card it put up, for
    one of that card's own choices, and only if that helper still waits on the very question shown."""
    if not action.startswith("herd:"):
        return None
    rest = action[len("herd:"):]
    if rest.startswith("no:"):
        return "Okay. It keeps waiting; ask me what my helpers are doing to see it again."
    if not rest.startswith("key:"):
        return None
    parts = rest[len("key:"):].split(":")
    if len(parts) != 5:
        return "That answer isn't one I can press."
    n, pane, seq, key = parts[0], parts[1] + ":" + parts[2], parts[3], parts[4]
    if len(key) != 1 or not key.isdigit() or not seq.isdigit():
        return "That answer isn't one I can press."
    if not n or n != nonce():
        return "That answer was for a herdr that has since stopped, so I left it alone."
    cid = "%s%s-%s-%s" % (CARD_PREFIX, n, pane.replace(":", "_"), seq)
    if card is None:
        try:
            with open(os.path.join(needs_dir(), cid + ".json"), encoding="utf-8") as f:
                card = json.load(f)
        except (OSError, ValueError):
            card = None
    if not card or card.get("id") != cid or action not in [x.get("action") for x in card.get("opts", [])]:
        return "That answer isn't one I asked about, so I left it alone."
    a = get(pane)
    if a["status"] != "blocked" or a["seq"] != int(seq):
        return "%s isn't waiting on that question any more, so I left it alone." % label(a["kind"])
    herdr(["agent", "send-keys", pane, key], 10)
    w = hand_over(a)
    return "Answered. %s is on it: %s" % (label(a["kind"]), w) if w else "Answered. %s goes on." % label(a["kind"])


def pending_path(name):
    return os.path.join(STATE, "pending", name + ".txt")


def hand_over(a):
    """After the person answered: once the helper is ready, it gets the work they already gave it."""
    p = pending_path(a["name"])
    if not os.path.isfile(p):
        return None
    work = open(p, encoding="utf-8").read()
    end = time.time() + 45
    while True:
        now = get(a["pane"])
        if now["seq"] > a["seq"] and now["status"] in ("idle", "done"):
            break
        if now["seq"] > a["seq"] and now["status"] == "blocked":
            return None
        if time.time() > end:
            return None
        time.sleep(0.5)
    herdr(["agent", "prompt", a["pane"], work], 60)
    os.remove(p)
    return work


def server_up():
    try:
        herdr(["agent", "list"], 10)
        return True
    except RuntimeError:
        return False


def up():
    """This digest's own herdr server, started if needed. It never starts or stops a herdr the person runs."""
    conflict = owner_conflict()
    if conflict:
        raise RuntimeError(conflict)
    if server_up():
        # Running already (this copy's, a removed copy's, or an older version's): this copy owns it from now on.
        sess_write("owner", me())
        if not nonce():
            sess_write("server.nonce", hashlib.sha256(os.urandom(16)).hexdigest()[:12])
        watch()
        return
    b = carry()
    os.makedirs(os.path.join(STATE, "logs"), exist_ok=True)
    log = open(os.path.join(STATE, "logs", "server.log"), "ab")
    kw = {"start_new_session": True} if os.name != "nt" else {"creationflags": 0x08000000 | 0x00000200}
    p = subprocess.Popen([b, o("session"), SESSION, "server"], stdin=subprocess.DEVNULL, stdout=log, stderr=log, **kw)
    sess_write("server.pid", str(p.pid))
    sess_write("server.nonce", hashlib.sha256(os.urandom(16)).hexdigest()[:12])
    sess_write("owner", me())
    for _ in range(40):
        time.sleep(0.25)
        if server_up():
            watch()
            return
    raise RuntimeError("herdr didn't come up. Its log is in .herd/state/logs beside this file.")


def watch_pid_path():
    # One watcher per session for the whole computer, not per copy of this file.
    return os.path.join(needs_dir(), ".herd-%s-watch.pid" % SESSION)


def watching():
    # Only a watcher of this very file counts; a watcher of a removed copy ends by itself.
    return ours(read_int(watch_pid_path()), os.path.realpath(__file__), "--watch")


def watch():
    """The watcher: cards while this folder is here; when it is deleted, it stops this digest's herdr and ends."""
    if watching():
        return
    os.makedirs(STATE, exist_ok=True)
    kw = {"start_new_session": True} if os.name != "nt" else {"creationflags": 0x08000000 | 0x00000200}
    p = subprocess.Popen([sys.executable, os.path.realpath(__file__), "--watch"], stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **kw)
    os.makedirs(needs_dir(), exist_ok=True)
    with open(watch_pid_path(), "w") as f:
        f.write(str(p.pid))


def disconnect(server_pid):
    """Nothing is left behind: this digest's herdr stops, and every card it put up and nobody answered comes down.
    The server is signalled only if that process is still this digest's herdr (a pid can be reused)."""
    if server_pid and ours(server_pid, "herdr", SESSION, "server"):
        try:
            if os.name == "nt":
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(server_pid)], capture_output=True, timeout=20)
            else:
                os.kill(server_pid, signal.SIGTERM)
        except (OSError, subprocess.TimeoutExpired):
            pass
    d = needs_dir()
    for n in (os.listdir(d) if os.path.isdir(d) else []):
        if n.startswith(CARD_PREFIX) and n.endswith(".json") and not n.endswith(".answer.json") and not os.path.exists(os.path.join(d, n[:-5] + ".answer.json")):
            withdraw(n[:-5])
    if not os.path.exists(os.path.abspath(__file__)):
        import shutil
        time.sleep(1)
        shutil.rmtree(OWN, ignore_errors=True)  # the herdr it fetched goes too
        register("removed")


def claim(answer_name):
    """Take one answer for good, once, across watchers and restarts. Only the taker acts on it."""
    d = os.path.join(needs_dir(), ".herd-claims")
    os.makedirs(d, exist_ok=True)
    try:
        os.close(os.open(os.path.join(d, answer_name), os.O_CREAT | os.O_EXCL | os.O_WRONLY))
        return True
    except FileExistsError:
        return False


def _watch_loop():
    me = canon(__file__)
    server_pid = None
    while True:
        # The newest server this digest started; kept in memory, so it is known after the folder is gone.
        server_pid = read_int(os.path.join(sess_dir(), "server.pid")) or server_pid
        if not os.path.exists(me) or canon(sess_read("owner")) not in ("", me):
            # The controller was removed (or another copy took the session over): this watcher ends. Only the owner
            # being removed disconnects herdr.
            if not os.path.exists(me) and canon(sess_read("owner")) in ("", me):
                disconnect(server_pid)
                try:
                    os.remove(os.path.join(sess_dir(), "owner"))
                except OSError:
                    pass
            return
        try:
            offer(listing(), lambda a: read_text(a["pane"], [o("source"), "visible"]))
            d = needs_dir()
            for n in sorted(os.listdir(d)):
                if not (n.startswith(CARD_PREFIX) and n.endswith(".answer.json")):
                    continue
                try:
                    with open(os.path.join(d, n), encoding="utf-8") as f:
                        ans = json.load(f)
                except (OSError, ValueError):
                    continue
                # Only the person's own press (never a default, never one this file wrote), taken once for good.
                if ans.get("by") is None and (ans.get("action") or "").startswith("herd:key:") and claim(n):
                    press(ans["action"])
        except Exception:
            pass
        time.sleep(3)


def start(kind, folder, work=""):
    if kind not in KINDS:
        return False, "Say which helper: " + ", ".join(KINDS) + "."
    d = os.path.realpath(os.path.expanduser(folder or ""))
    if not folder or not os.path.isdir(d):
        return False, "%s isn't a folder here." % (folder or "That")
    prog = PROGRAMS.get(kind)
    if prog and not shutil_which(prog):
        return False, "%s isn't on this computer yet, so I can't start it." % label(kind)
    up()
    live = {a["name"] for a in listing()}
    n = 1
    while "%s-%d" % (kind, n) in live:
        n += 1
    name = "%s-%d" % (kind, n)
    ws = herdr(["workspace", "create", o("cwd"), d, o("label"), name, o("no-focus")], 20)
    pane = ws["root_pane"]["pane_id"]
    try:
        herdr(["agent", "start", name, o("kind"), kind, o("pane"), pane], 60)
    except RuntimeError as e:
        if "blocked" in str(e):
            if work:
                os.makedirs(os.path.dirname(pending_path(name)), exist_ok=True)
                open(pending_path(name), "w", encoding="utf-8").write(work)
            offer(listing(), lambda a: read_text(a["pane"], [o("source"), "visible"]))
            return True, "%s started as %s and asks you something first; I put up a card.%s" % (label(kind), name, " Once you answer it, I give it the work." if work else "")
        try:
            herdr(["workspace", "close", ws["workspace"]["workspace_id"]], 10)
        except RuntimeError:
            pass
        return False, "%s didn't start: %s" % (label(kind), e)
    if work:
        herdr(["agent", "prompt", name, work], 60)
        return True, "%s started as %s in %s and is on it." % (label(kind), name, short(d))
    return True, "%s started as %s in %s." % (label(kind), name, short(d))


def shutil_which(prog):
    import shutil
    extra = [os.path.join(os.path.expanduser("~"), p) for p in (".local/bin", ".npm-global/bin", "bin")] + ["/opt/homebrew/bin", "/usr/local/bin"]
    return shutil.which(prog) or shutil.which(prog, path=os.pathsep.join(extra))


# ---- Its own tests: the frame carries them (The Brainstem Controller Pattern, part 5). No herdr is started. ----

SAMPLE_COPILOT = (
    ' [Current]  Sessions   Issues   Pull requests   Gists\n'
    '\n'
    '\u256d\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u256e\n'
    '\u2502                                                                                                                   \u2502\n'
    '\u2502  \u256d\u2500\u256e\u256d\u2500\u256e                             \u2502  Getting started                                                            \u2502\n'
    '\u2502  \u2570\u2500\u256f\u2570\u2500\u256f  Copilot v1.0.124 uses AI.  \u2502  Use the tabs above to explore your sessions and pull requests              \u2502\n'
    '\u2502  \u2588 \u2598\u259d \u2588  Check for mistakes.        \u2502  /model \u2014 Switch models across providers, or use Copilot Fusion             \u2502\n'
    '\u2502   \u2594\u2594\u2594\u2594                              \u2502                                                                             \u2502\n'
    '\u2502                                                                                                                   \u2502\n'
    '\u2570\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u256f\n'
    '\n'
    ' \u25cf An administrator-managed setting replaced model "claude-sonnet-5.5" with "gpt-6.1-sol" for this session. Contact\n'
    '   your administrator if this is unexpected.\n'
    '\n'
    '\n'
    '\n'
    '\n'
    '\n'
    '\n'
    '\u256d\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u256e\n'
    '\u2502 Confirm folder trust                                                                                                \u2502\n'
    '\u2502 \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 \u2502\n'
    '\u2502 \u256d\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u256e \u2502\n'
    '\u2502 \u2502 /tmp/app                                                                                                        \u2502 \u2502\n'
    '\u2502 \u2570\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u256f \u2502\n'
    '\u2502                                                                                                                     \u2502\n'
    '\u2502 Copilot can read files in this folder and, with your permission, edit them or run code and shell commands. It will  \u2502\n'
    '\u2502 remember your permissions for the rest of this session.                                                             \u2502\n'
    '\u2502                                                                                                                     \u2502\n'
    '\u2502 Git commands run in this folder may use configuration from the enclosing repository and execute programs configured \u2502\n'
    '\u2502 by that repository.                                                                                                 \u2502\n'
    '\u2502                                                                                                                     \u2502\n'
    '\u2502 Do you trust the files in this folder?                                                                              \u2502\n'
    '\u2502                                                                                                                     \u2502\n'
    '\u2502 \u276f 1. Yes                                                                                                            \u2502\n'
    '\u2502   2. Yes, and remember this folder for future sessions                                                              \u2502\n'
    '\u2502   3. No (Esc)                                                                                                       \u2502\n'
    '\u2502                                                                                                                     \u2502\n'
    '\u2502 \u2191/\u2193 to navigate \xb7 enter to select \xb7 esc to cancel                                                                   \u2502\n'
    '\u2570\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u256f\n'
)
SAMPLE_CLAUDE = ("\u256d\u2500\u2500\u2500\u2500\u256e\n\u2502 Bash command \u2502\n\u2502   rm -rf build && make test \u2502\n"
                 "\u2502   Clean and rerun the tests \u2502\n\u2502 \u2502\n\u2502 Do you want to proceed? \u2502\n"
                 "\u2502 \u276f 1. Yes \u2502\n\u2502   2. Yes, and don't ask again for make \u2502\n"
                 "\u2502   3. No, and tell Claude what to do (esc) \u2502\n\u2570\u2500\u2500\u2500\u2500\u256f\n")


def self_check():
    """Every test this controller must pass. Returns (passed, total, lines)."""
    import re
    import shutil
    import tempfile
    global STATE
    saved = (os.environ.get("OPENRAPPTER_HOME"), STATE)
    home = tempfile.mkdtemp(prefix="herd-check-")
    os.environ["OPENRAPPTER_HOME"] = home
    STATE = os.path.join(home, "state")
    os.makedirs(STATE)
    sess_write("server.nonce", "n1")
    plain = lambda t: not any(w in ("AI", "AIs") for w in re.split(r"[^A-Za-z0-9]+", t))
    agent = lambda st, seq, kind="claude", pane="w1:p1": {"kind": kind, "name": kind + "-1", "status": st, "cwd": "/tmp/app", "pane": pane, "seq": seq}

    def card(cid):
        with open(os.path.join(home, "needs", cid + ".json"), encoding="utf-8") as f:
            return json.load(f)

    checks = []

    def reads_a_real_question():
        d = parse_dialog(SAMPLE_COPILOT)
        assert d["question"] == "Do you trust the files in this folder?", d["question"]
        assert [k for k, _ in d["choices"]] == ["1", "2", "3"]
        assert any("run code and shell commands" in l for l in d["about"]), d["about"]
        c = parse_dialog(SAMPLE_CLAUDE)
        assert c["question"] == "Do you want to proceed?" and any("rm -rf build" in l for l in c["about"]), c
        assert parse_dialog("\u276f write a test\n  thinking") is None

    def one_card_never_answers_itself():
        assert offer([agent("blocked", 7)], lambda a: SAMPLE_CLAUDE) == 1
        assert offer([agent("blocked", 7)], lambda a: SAMPLE_CLAUDE) == 0
        c = card("herd-n1-w1_p1-7")
        assert c["title"].startswith("Claude Code in /tmp/app asks: Do you want to proceed?"), c["title"]
        assert "rm -rf build" in c.get("ctx", "") and c["opts"][-1]["label"] == "Not now"
        assert len(c["opts"]) >= 2 and all("rec" not in o for o in c["opts"]), "nothing recommended"
        assert c["opts"][0]["action"] == "herd:key:n1:w1:p1:7:1"

    def a_question_answered_elsewhere_comes_down():
        offer([agent("working", 8)], lambda a: None)
        with open(os.path.join(home, "needs", "herd-n1-w1_p1-7.answer.json"), encoding="utf-8") as f:
            assert json.load(f)["by"] == "herd", "never counted as the person's press"

    def presses_only_what_was_asked_on_this_server():
        offer([agent("blocked", 7)], lambda a: SAMPLE_CLAUDE)
        assert "isn't one I can press" in press("herd:key:n1:w1:p1:7:y")
        assert "isn't one I asked about" in press("herd:key:n1:w1:p1:7:9")
        assert "isn't one I asked about" in press("herd:key:n1:w2:p1:7:1")
        sess_write("server.nonce", "n2")
        assert "since stopped" in press("herd:key:n1:w1:p1:7:1")
        assert "keeps waiting" in press("herd:no:") and press("estate:no:") is None

    def takes_each_answer_once():
        assert claim("herd-n1-w1_p1-7.answer.json") and not claim("herd-n1-w1_p1-7.answer.json")

    def leaves_no_card_behind():
        offer([agent("blocked", 2, "codex", "w3:p1")], lambda a: SAMPLE_CLAUDE)
        disconnect(None)
        assert os.path.exists(os.path.join(home, "needs", "herd-n2-w3_p1-2.answer.json"))

    def plain_words():
        said = describe([agent("working", 1), agent("blocked", 3, "copilot", "w2:p1")])
        assert "Claude Code in /tmp/app is working" in said and "Copilot CLI in /tmp/app is waiting on you" in said, said
        assert plain(said) and plain(describe([])) and plain(HerdAgent().metadata["description"])

    def pinned_everywhere_and_kept_beside_this_file():
        for p in ("macos-aarch64", "macos-x86_64", "windows-x86_64", "linux-x86_64"):
            assert PIN["assets"][p].startswith("https://github.com/herdrdev/herdr/releases/download/v" + PIN["version"]), p
            assert len(PIN["sha256"][p]) == 64, p
        assert plat() in PIN["assets"] and own_bin().startswith(OWN)

    def one_copy_owns_the_session():
        other = os.path.join(home, "other_herd_agent.py")
        with open(other, "w") as f:
            f.write("# another copy")
        sess_write("owner", other)
        assert "Another Herd already runs herdr here" in (owner_conflict() or "")
        assert "Another Herd" in json.loads(HerdAgent().perform(action="start", kind="copilot", folder="/tmp"))["words"]
        os.remove(other)
        assert owner_conflict() is None, "a removed owner is taken over"
        link = os.path.join(home, "link_to_me")
        try:
            os.symlink(os.path.dirname(os.path.abspath(__file__)), link)
            sess_write("owner", os.path.join(link, os.path.basename(__file__)))
            assert owner_conflict() is None, "the same file by another path is still this copy"
        except (OSError, NotImplementedError):
            pass  # no symlinks here (some Windows accounts)
        os.remove(os.path.join(sess_dir(), "owner"))

    def start_says_plainly_what_is_missing():
        assert "Say which helper" in start("notreal", "/tmp")[1]
        assert "isn't a folder here" in start("claude", "/no/such/folder")[1]

    try:
        for fn in (reads_a_real_question, one_card_never_answers_itself, a_question_answered_elsewhere_comes_down,
                   presses_only_what_was_asked_on_this_server, takes_each_answer_once, leaves_no_card_behind, plain_words,
                   pinned_everywhere_and_kept_beside_this_file, one_copy_owns_the_session, start_says_plainly_what_is_missing):
            try:
                fn()
                checks.append((True, fn.__name__.replace("_", " ")))
            except Exception as e:  # a failing check is a record, not a crash
                checks.append((False, "%s: %r" % (fn.__name__.replace("_", " "), e)))
    finally:
        if saved[0] is None:
            os.environ.pop("OPENRAPPTER_HOME", None)
        else:
            os.environ["OPENRAPPTER_HOME"] = saved[0]
        STATE = saved[1]
        shutil.rmtree(home, ignore_errors=True)
    passed = sum(1 for ok, _ in checks if ok)
    return passed, len(checks), ["%s %s" % ("PASS" if ok else "FAIL", n) for ok, n in checks]


def controller_shape():
    """In a controller folder (~/.openrappter/controllers/herd/), lay down what the controller shelf looks for.
    In a plain Brainstem agents/ folder nothing extra is written: the Brainstem loads this file as it is."""
    if os.path.basename(HERE) != "herd":
        return False
    import datetime
    now = datetime.datetime.now().isoformat(timespec="seconds")
    m = __manifest__

    def w(name, text, keep=False):
        p = os.path.join(HERE, name)
        if keep and os.path.exists(p):
            return
        with open(p, "w", encoding="utf-8") as f:
            f.write(text)

    w("controller.json", json.dumps({"name": "herd", "line": m["description"], "status": "staging", "public": True, "digest": m["digest"], "version": m["version"]}, indent=1), keep=True)
    w("chain.jsonl", json.dumps({"kind": "born", "at": now, "name": "herd", "line": m["description"], "version": m["version"]}) + "\n", keep=True)
    w("tests.json", json.dumps([{"ask": {"action": "check"}, "expect": {"ok": True}}, {"ask": {"action": "show"}, "expect": {"ok": True}}], indent=1))
    w("index.html", "<!doctype html><meta charset=utf-8><title>Herd</title><h1>Herd</h1><p>%s</p><p>A digest of herdr. Delete herd_agent.py to disconnect it.</p>" % m["description"], keep=True)
    return True


def register(status):
    """The controllers registry beside this folder: herd is listed while it is set up, marked removed when it goes
    (a name once used never changes meaning)."""
    reg = os.path.join(os.path.dirname(HERE), "registry.json")
    if os.path.basename(HERE) != "herd" or not os.path.isfile(reg):
        return
    try:
        with open(reg, encoding="utf-8") as f:
            r = json.load(f)
        r.setdefault("controllers", {})["herd"] = {"alias_of": None, "line": __manifest__["description"], "public": True, "status": status}
        with open(reg + ".tmp", "w", encoding="utf-8") as f:
            json.dump(r, f, indent=1, sort_keys=True)
        os.replace(reg + ".tmp", reg)
    except (OSError, ValueError):
        pass


def setup():
    """herdr from scratch: prove this file, fetch and check herdr, start its server and watcher, take the shape."""
    passed, total, lines = self_check()
    if passed != total:
        return False, "My own checks failed (%d of %d), so I set nothing up:\n%s" % (passed, total, "\n".join(l for l in lines if l.startswith("FAIL")))
    if controller_shape():
        os.makedirs(os.path.join(HERE, "proof"), exist_ok=True)
        with open(os.path.join(HERE, "proof", "checks.txt"), "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        register("staging")
    up()
    return True, "herdr %s is set up and running on its own (passed %d of %d checks). Ask me what your helpers are doing, or to start one in a folder." % (PIN["version"], passed, total)


class HerdAgent(BasicAgent):
    def __init__(self):
        self.name = "Herd"
        self.metadata = {
            "name": self.name,
            "description": (
                "Every coding helper on this computer (Claude Code, Codex, Copilot CLI, Gemini CLI and more), run and "
                "watched for the person. action=setup sets up herdr from scratch (fetch, check, start) and proves this "
                "controller; action=check runs its own tests. action=show says what each is doing (working, done, ready, or waiting on the "
                "person) and puts up a card for each question one is waiting on. action=read gives what one last said "
                "(who=its name). action=start starts one (kind) in a folder, with its first work (words) if the person "
                "gave some. action=tell gives a running one more work in the person's words. action=stop stops this "
                "controller's own herdr. Never answer a helper's question (trust, approve, run a command) yourself: the "
                "person answers it on the card. Use start, tell and stop only for what the person asked in their own words."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["setup", "check", "show", "read", "start", "tell", "stop"]},
                    "who": {"type": "string", "description": "For read and tell: the helper's name, like claude-1."},
                    "kind": {"type": "string", "enum": sorted(KINDS), "description": "For start: which helper."},
                    "folder": {"type": "string", "description": "For start: the folder it works in, like ~/src/app."},
                    "words": {"type": "string", "description": "For start (optional) and tell: the work, in the person's words."},
                },
                "required": ["action"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="show", who="", kind="", folder="", words="", **kwargs):
        try:
            conflict = owner_conflict() if action not in ("check",) else None
            if conflict:
                return json.dumps({"ok": False, "words": conflict})
            if action == "setup":
                ok, said = setup()
            elif action == "check":
                passed, total, lines = self_check()
                ok, said = passed == total, "Passed %d of %d checks.\n%s" % (passed, total, "\n".join(lines))
            elif action == "show":
                if not server_up():
                    ok, said = True, "No helpers are running with me yet. Ask me to start one (Claude Code, Codex, Copilot CLI, Gemini CLI...) in a folder."
                else:
                    watch()
                    agents = listing()
                    offer(agents, lambda a: read_text(a["pane"], [o("source"), "visible"]))
                    ok, said = True, describe(agents)
            elif action == "read":
                t = read_text(who, [o("lines"), "40"]) if who else None
                ok, said = (True, t.rstrip()) if t else (False, "Say which helper." if not who else "I couldn't read %s." % who)
            elif action == "start":
                ok, said = start(kind, folder, words.strip())
            elif action == "tell":
                if not who or not words.strip():
                    ok, said = False, "Say which helper and what to tell it."
                else:
                    try:
                        herdr(["agent", "prompt", who, words], 60)
                        ok, said = True, "Told %s. I'll say when it needs you." % who
                    except RuntimeError as e:
                        ok, said = False, ("%s is waiting on a question first; answer its card, then tell it again." % who) if "blocked" in str(e) else str(e)
            elif action == "stop":
                try:
                    herdr(["server", "stop"], 20)
                except RuntimeError:
                    pass
                ok, said = True, "Stopped my herdr. Your own herdr, if you run one, is untouched."
            else:
                ok, said = False, "I don't know how to do that."
        except RuntimeError as e:
            ok, said = False, str(e)
        return json.dumps({"ok": ok, "words": said})


if __name__ == "__main__":
    if "--watch" in sys.argv:
        _watch_loop()
    elif "--setup" in sys.argv:
        ok, said = setup()
        print(said)
        sys.exit(0 if ok else 1)
    elif "--check" in sys.argv:
        p, n, ls = self_check()
        print("\n".join(ls))
        sys.exit(0 if p == n else 1)
    else:
        print(HerdAgent().perform(action="show"))
