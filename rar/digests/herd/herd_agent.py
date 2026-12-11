"""herd_agent.py: the herdr digest. Every coding helper on this computer, seen and steered from OpenRappter.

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
STATE = os.path.join(HERE, "state")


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
    return os.path.join(HERE, "herdr", PIN["version"], "herdr.exe" if sys.platform.startswith("win") else "herdr")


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


def card_id(a):
    return "%s%s-%d" % (CARD_PREFIX, a["pane"].replace(":", "_"), a["seq"])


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
        opts = [{"label": w, "action": "herd:key:%s:%d:%s" % (a["pane"], a["seq"], k)} for k, w in dlg["choices"]]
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


def press(action):
    """A person's press on a herd card. The key goes only if that helper still waits on the very question shown."""
    if not action.startswith("herd:"):
        return None
    rest = action[len("herd:"):]
    if rest.startswith("no:"):
        return "Okay. It keeps waiting; ask me what my helpers are doing to see it again."
    if not rest.startswith("key:"):
        return None
    pane_seq_key = rest[len("key:"):]
    pane_seq, _, key = pane_seq_key.rpartition(":")
    pane, _, seq = pane_seq.rpartition(":")
    if len(key) != 1 or not key.isdigit() or not seq.isdigit():
        return "That answer isn't one I can press."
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
    if server_up():
        watch()
        return
    b = carry()
    os.makedirs(os.path.join(STATE, "logs"), exist_ok=True)
    log = open(os.path.join(STATE, "logs", "server.log"), "ab")
    kw = {"start_new_session": True} if os.name != "nt" else {"creationflags": 0x08000000 | 0x00000200}
    p = subprocess.Popen([b, o("session"), SESSION, "server"], stdin=subprocess.DEVNULL, stdout=log, stderr=log, **kw)
    with open(os.path.join(STATE, "server.pid"), "w") as f:
        f.write(str(p.pid))
    for _ in range(40):
        time.sleep(0.25)
        if server_up():
            watch()
            return
    raise RuntimeError("herdr didn't come up. Its log is in this controller's state/logs.")


def watching():
    try:
        pid = int(open(os.path.join(STATE, "watch.pid")).read())
        os.kill(pid, 0)
        return True
    except (OSError, ValueError):
        return False


def watch():
    """The watcher: cards while this folder is here; when it is deleted, it stops this digest's herdr and ends."""
    if watching():
        return
    os.makedirs(STATE, exist_ok=True)
    kw = {"start_new_session": True} if os.name != "nt" else {"creationflags": 0x08000000 | 0x00000200}
    p = subprocess.Popen([sys.executable, os.path.abspath(__file__), "--watch"], stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **kw)
    with open(os.path.join(STATE, "watch.pid"), "w") as f:
        f.write(str(p.pid))


def disconnect(server_pid):
    """Nothing is left behind: this digest's herdr stops, and every card it put up and nobody answered comes down."""
    if server_pid:
        try:
            os.kill(server_pid, signal.SIGTERM)
        except OSError:
            pass
    d = needs_dir()
    for n in (os.listdir(d) if os.path.isdir(d) else []):
        if n.startswith(CARD_PREFIX) and n.endswith(".json") and not n.endswith(".answer.json") and not os.path.exists(os.path.join(d, n[:-5] + ".answer.json")):
            withdraw(n[:-5])


def _watch_loop():
    me = os.path.abspath(__file__)
    server_pid = None
    seen = set()
    try:
        server_pid = int(open(os.path.join(STATE, "server.pid")).read())
    except (OSError, ValueError):
        pass
    while True:
        if not os.path.exists(me):
            # The controller was removed: disconnect. Its herdr and its open cards go with it.
            disconnect(server_pid)
            return
        try:
            offer(listing(), lambda a: read_text(a["pane"], [o("source"), "visible"]))
            d = needs_dir()
            for n in os.listdir(d):
                if n.startswith(CARD_PREFIX) and n.endswith(".answer.json") and n not in seen:
                    seen.add(n)
                    try:
                        ans = json.load(open(os.path.join(d, n), encoding="utf-8"))
                    except (OSError, ValueError):
                        continue
                    # Only the person's own press: never a default, never one this file wrote.
                    if ans.get("by") is None and (ans.get("action") or "").startswith("herd:key:"):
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


class HerdAgent(BasicAgent):
    def __init__(self):
        self.name = "Herd"
        self.metadata = {
            "name": self.name,
            "description": (
                "Every coding helper on this computer (Claude Code, Codex, Copilot CLI, Gemini CLI and more), run and "
                "watched for the person. action=show says what each is doing (working, done, ready, or waiting on the "
                "person) and puts up a card for each question one is waiting on. action=read gives what one last said "
                "(who=its name). action=start starts one (kind) in a folder, with its first work (words) if the person "
                "gave some. action=tell gives a running one more work in the person's words. action=stop stops this "
                "controller's own herdr. Never answer a helper's question (trust, approve, run a command) yourself: the "
                "person answers it on the card. Use start, tell and stop only for what the person asked in their own words."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["show", "read", "start", "tell", "stop"]},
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
            if action == "show":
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
    else:
        print(HerdAgent().perform(action="show"))
