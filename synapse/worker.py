#!/usr/bin/env python3
"""Synapse spare worker. Started by Synapse (Rust) before any chat arrives.

It imports the unchanged pinned Brainstem kernel once (warm), prints READY, then reads
one job per line on stdin: {"home": <dir>, "book": <file>, "body": {...}}.
For a job it points the kernel's soul, agents and memory at that home only, answers
through the kernel's own /chat route, prints one JSON line, and (unless --loop, the
pinned lane) EXITS, so nothing it loaded survives into another home's call.
Works the same on Windows (no fork needed): Synapse starts a fresh spare instead.
"""
import argparse, glob, io, json, os, random, sys

ap = argparse.ArgumentParser()
ap.add_argument("--kernel", required=True)
ap.add_argument("--layer", help="optional file with apply(), run before the kernel loads (e.g. Windows own_ai.py)")
ap.add_argument("--zygote", action="store_true",
                help="Mac/Linux: stay warm; fork one clean child per job; the child answers, writes its reply file, exits")
ap.add_argument("--site", help="extra site-packages folder (Windows: run the real Python, not the venv launcher)")
ap.add_argument("--loop", action="store_true", help="pinned lane: serve many jobs for one home")
a = ap.parse_args()

out = sys.stdout
_log = sys.stderr


class RoomTagged:
    """Writes to the shared worker log with "[home=<name> pid=<pid>] " at the start of every line, so lines from
    overlapping homes can be told apart. Text is otherwise passed through unchanged."""

    def __init__(self, stream, home):
        self.stream, self.tag, self.at_start = stream, "[home=%s pid=%d] " % (os.path.basename(home), os.getpid()), True

    def write(self, s):
        if not s:
            return 0
        parts = s.split("\n")
        buf = []
        for i, part in enumerate(parts):
            if i:
                buf.append("\n")
                self.at_start = True
            if part:
                if self.at_start:
                    buf.append(self.tag)
                buf.append(part)
                self.at_start = False
        self.stream.write("".join(buf))
        return len(s)

    def flush(self):
        self.stream.flush()

    def __getattr__(self, name):
        return getattr(self.stream, name)


sys.stdout = sys.stderr            # kernel prints go to the log, never into the reply line
if a.site:
    import site
    site.addsitedir(a.site)
LAYER = None
if a.layer:  # wrap-never-replace: the layer patches in memory; the kernel files stay unchanged
    sys.path.insert(0, os.path.dirname(os.path.abspath(a.layer)))
    LAYER = __import__(os.path.splitext(os.path.basename(a.layer))[0])
    LAYER.apply()
KERNEL = os.path.abspath(a.kernel)
os.chdir(KERNEL)
sys.path.insert(0, KERNEL)
import brainstem as K               # noqa: E402  module setup only; its __main__ does not run
import local_storage as LS          # noqa: E402
if not a.layer:
    _m = os.environ.get("SYNAPSE_MODEL", "claude-haiku-5.5")
    if _m != "kernel":  # "kernel": keep the kernel's own pick (its saved model or GITHUB_MODEL)
        K.MODEL = _m
K._register_shims()

_orig = K.run_tool_calls
called = []


def _rec(tool_calls, agents, session_id=None):
    called.extend(tc.get("function", {}).get("name") for tc in tool_calls)
    return _orig(tool_calls, agents, session_id)


K.run_tool_calls = _rec


PLACEHOLDER_TOKENS = {"own-ai"}


def _command_keeps_own_sign_in(layer):
    """The layer sets GITHUB_TOKEN=own-ai (a stand-in, not a credential) so the kernel starts. A command such as copilot
    reads GITHUB_TOKEN too and would take the stand-in as a bad sign-in. So, for the command only, drop the stand-in
    and let the command use its own sign-in. Real tokens are passed through untouched."""
    import subprocess, types
    if getattr(layer, "subprocess", None) is None or getattr(layer.subprocess, "_synapse", False):
        return
    sp = types.ModuleType("subprocess"); sp.__dict__.update(subprocess.__dict__); sp._synapse = True

    def run(*args, **kw):
        env = dict(kw.get("env") or os.environ)
        for k in ("GITHUB_TOKEN", "GH_TOKEN", "COPILOT_GITHUB_TOKEN"):
            if env.get(k) in PLACEHOLDER_TOKENS:
                env.pop(k)
        kw["env"] = env
        return subprocess.run(*args, **kw)
    sp.run = run
    layer.subprocess = sp


def _agent_files():
    """The agents one call loads: the global set (<root>/agents/) and then the home's own (its GUID folder), the
    home's file winning when both have the same file name. The home's memory stays its own."""
    files = {}
    for folder in (GLOBAL_AGENTS, K.AGENTS_PATH):
        if folder and os.path.isdir(folder):
            for p in sorted(glob.glob(os.path.join(folder, "*_agent.py"))):
                files[os.path.basename(p)] = p
    return files


def _load_global_and_home():
    agents = {}
    for p in _agent_files().values():
        for name, instance in K._load_agent_from_file(p).items():
            agents[name] = instance
    return agents


GLOBAL_AGENTS = None


def job(j):
    global GLOBAL_AGENTS
    home = os.path.abspath(j["home"])
    sys.stdout = sys.stderr = RoomTagged(_log, home)  # every log line names the home that wrote it
    # homes live at <root>/homes/<name>; the global agents are <root>/agents.
    GLOBAL_AGENTS = os.path.join(os.path.dirname(os.path.dirname(home)), "agents")
    K.load_agents = _load_global_and_home
    os.chdir(home)
    K.SOUL_PATH = os.path.join(home, "soul.md")
    K.AGENTS_PATH = os.path.join(home, "agents")
    src = j.get("source")  # a repo-pointer home: agents/ and soul.md come from the cached commit
    if src:
        K.AGENTS_PATH = os.path.join(src, "agents")
        if os.path.exists(os.path.join(src, "soul.md")):
            K.SOUL_PATH = os.path.join(src, "soul.md")
    LS._DATA_DIR = os.path.join(home, "memory")
    # The home's chat log ("book"): load it first, so saving keeps the old turns, then save after the call.
    # (A kernel running as its own server loads it at start and saves it on a timer; a worker must do both.)
    K._flight_log_file = j["book"]
    K._flight_log = []
    K._tlog_load()
    called.clear()
    os.environ["SYNAPSE_HOPS"] = str(int(j.get("hops") or 0))  # how deep a home asking a home is (ask_home_agent.py)
    if j.get("ai"):  # the home's card names its own answering command (e.g. copilot); the layer runs it
        if LAYER is None or not hasattr(LAYER, "AI"):
            raise RuntimeError("this home answers through %r but no layer that runs a command is loaded" % j["ai"])
        LAYER.AI = j["ai"]
        _command_keeps_own_sign_in(LAYER)
        os.environ.pop("BRAINSTEM_AI_STDIN", None)  # the prompt goes in as the command's last word
    try:
        with K.app.test_client() as c:
            if j.get("raw"):  # any path Synapse does not own (the web page at /, /agents, ...): the kernel answers
                raw = j["raw"]
                r = c.open(raw["path"], method=raw["method"], data=raw.get("body_latin1", "").encode("latin-1"),
                           headers={"Content-Type": raw.get("content_type") or "application/octet-stream"},
                           environ_base={"REMOTE_ADDR": "127.0.0.1"})
                res = {"status": r.status_code, "raw": True, "content_type": r.headers.get("Content-Type", ""),
                       "body_latin1": r.get_data().decode("latin-1")}
            else:
                r = c.post("/chat", json=j["body"], environ_base={"REMOTE_ADDR": "127.0.0.1"})
                res = {"status": r.status_code, "kernel_response": r.get_json()}
    finally:
        K._tlog_save()
    res.update({"agents_called": list(called), "worker_pid": os.getpid(), "rand": random.getrandbits(32),
                "agents_loaded": sorted(_agent_files())})
    return res


out.write("READY %d\n" % os.getpid()); out.flush()

if a.zygote:
    # One warm parent holds the imported kernel. Each job gets a fork: a clean copy that loads only that home,
    # answers, and exits. Nothing a child loads or changes comes back to the parent. The parent never touches the
    # network (on macOS a network lookup in a parent before fork crashes its children).
    import threading
    _out_lock = threading.Lock()

    def _reap(jid, pid):
        _, st = os.waitpid(pid, 0)
        with _out_lock:
            out.write(json.dumps({"id": jid, "pid": pid, "exit": os.waitstatus_to_exitcode(st)}) + "\n"); out.flush()

    for line in sys.stdin:
        if not line.strip():
            continue
        j = json.loads(line)
        pid = os.fork()
        if pid == 0:
            random.seed()  # a fresh seed per child: forked children must not share the parent's random numbers
            try:
                res = job(j)
            except BaseException as e:
                res = {"status": 500, "error": repr(e), "worker_pid": os.getpid()}
            tmp = j["reply"] + ".tmp"
            with open(tmp, "w") as f:
                json.dump(res, f)
            os.replace(tmp, j["reply"])
            os._exit(0)
        threading.Thread(target=_reap, args=(j["id"], pid), daemon=True).start()
    sys.exit(0)

for line in sys.stdin:
    if not line.strip():
        continue
    try:
        res = job(json.loads(line))
    except BaseException as e:  # report, never hang the caller
        res = {"status": 500, "error": repr(e), "worker_pid": os.getpid()}
    out.write(json.dumps(res) + "\n"); out.flush()
    if not a.loop:
        break
