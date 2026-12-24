"""Memory-watch: says what is slowing this computer, and lets a stuck job carry on or stop.
It stops a job only with the person's own yes, and never touches a job that belongs to the system. Standard library only."""
import json, os, re, signal, subprocess, time
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {}

HERE = os.path.dirname(os.path.abspath(__file__))
APP = re.compile(r"openrappter", re.I)
CHAIN = os.path.join(HERE, "chain.jsonl")   # tests point this at their own folder

def _ps():
    return subprocess.run(["ps", "-axo", "pid=,ppid=,state=,%cpu=,rss=,user=,args="], capture_output=True, text=True, timeout=20).stdout

def parse_ps(text):
    rows = []
    for l in text.splitlines():
        p = l.split(None, 6)
        if len(p) < 7 or not p[0].isdigit(): continue
        rows.append({"pid": int(p[0]), "ppid": int(p[1]), "state": p[2], "cpu": float(p[3]), "mb": round(int(p[4]) / 1024),
                     "user": p[5], "args": p[6]})
    by = {r["pid"]: r for r in rows}
    for r in rows:   # ours = the app started it: the app itself or anything below it
        x, seen, ours = r, set(), False
        while x and x["pid"] not in seen:
            seen.add(x["pid"])
            if APP.search(x["args"].split(" --")[0]): ours = True; break
            x = by.get(x["ppid"])
        r["ours"] = ours
    return rows

def plain_name(args):
    return _raw_name(args).replace("_", " ")   # mds_stores reads as "mds stores": a job's name, not a term to define

def _raw_name(args):
    exe = args.split(" --")[0].strip()
    m = re.search(r"/([^/]+)\.app/", exe)
    if m: return _said(m.group(1))
    base = os.path.basename(exe.split(" ")[0])
    if base.startswith("python") and len(exe.split()) > 1: return os.path.basename(exe.split()[1])
    return _said(base) or exe[:40]

def _said(name):
    """A helper named like an app ID (com.apple.WebKit.WebContent, a Safari tab): its own last part, in words, or whose
    helper it is when that part says nothing (com.microsoft.dlp.daemon)."""
    if not re.fullmatch(r"(?:com|org|net|io|app|dev|group|co|me)(?:\.[A-Za-z0-9-]+)+", name): return name
    parts = name.split("."); last = parts[-1]
    if len(parts) > 2 and (last.isupper() or last.lower() in ("daemon", "agent", "helper", "service", "xpc", "main")): return parts[1].capitalize() + "'s helper"
    return re.sub(r"(?<=[a-z])(?=[A-Z])", " ", last)

def busiest_line(rows):
    live = [r for r in rows if r["state"][:1] != "T"]
    if not live: return "Nothing is working hard right now."
    top = max(live, key=lambda r: r["cpu"])
    if top["cpu"] < 30: return "Your computer is calm. No job is working hard."
    who = "I started it." if top["ours"] else "I did not start it."
    return "%s is working hardest right now. %s" % (plain_name(top["args"]), who)

def frozen_rows(rows):
    return [r for r in rows if r["state"][:1] == "T"]

def _row(rows, pid):
    return next((r for r in rows if r["pid"] == pid), None)

def _mine(r):
    return r and hasattr(os, "getuid") and r["user"] in (os.environ.get("USER", ""), str(os.getuid()), _me())

def _me():
    try:
        import pwd; return pwd.getpwuid(os.getuid()).pw_name
    except Exception: return ""

def _short(r): return {"pid": r["pid"], "name": plain_name(r["args"]), "memory_mb": r["mb"], "cpu": r["cpu"], "started_by_app": r["ours"]}

class MemoryWatchAgent(BasicAgent):
    def __init__(self):
        self.name = "memory-watch"
        self.metadata = {"name": self.name,
            "description": "When the computer feels slow or frozen: slow says which jobs work hardest and use the most memory; "
                           "frozen lists paused jobs; carry_on lets one run again; stop ends one, only after the person says yes.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["slow", "frozen", "carry_on", "stop"]},
                "job": {"type": "integer", "description": "carry_on, stop: the job number from slow or frozen."},
                "yes": {"type": "string", "description": "stop: the person's own 'yes'. Never fill this in for them."}},
                "required": []}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="slow", job=None, yes="", **kw):
        if os.name == "nt":
            return {"ok": False, "line": "I cannot look at the jobs on this computer yet. This works on a Mac now."}
        try: rows = parse_ps(_ps())
        except Exception:
            return {"ok": False, "line": "I could not read the list of jobs. Try again in a minute."}
        if action == "slow":
            top = sorted(rows, key=lambda r: -r["cpu"])[:5]; mem = sorted(rows, key=lambda r: -r["mb"])[:5]
            line = busiest_line(rows); fz = frozen_rows([r for r in rows if _mine(r)])
            if fz: line += " You have %d paused jobs. Ask me about frozen jobs." % len(fz)
            return {"ok": True, "busiest": [_short(r) for r in top], "most_memory": [_short(r) for r in mem], "line": line}
        if action == "frozen":
            fz = [r for r in frozen_rows(rows) if _mine(r)]
            line = ("None of your jobs is on hold." if not fz else
                    "You have %d paused jobs. The first is %s. I can let it carry on, or stop it with your yes." % (len(fz), plain_name(fz[0]["args"])))
            return {"ok": True, "frozen": [_short(r) for r in fz], "line": line}
        if action in ("carry_on", "stop"):
            try: pid = int(job)
            except (TypeError, ValueError):
                return {"ok": False, "state": "needs_job", "line": "Tell me which job. Use its number from the list."}
            r = _row(rows, pid)
            if not r: return {"ok": False, "state": "gone", "line": "That job is not running now."}
            if not _mine(r) or pid < 100:
                return {"ok": False, "state": "not_yours", "line": "The system owns that job. I leave it alone."}
            if pid in (os.getpid(), os.getppid()) or APP.search(r["args"].split(" --")[0]):
                return {"ok": False, "state": "is_the_app", "line": "That job is me. I do not stop myself."}
            name = plain_name(r["args"])
            if action == "carry_on":
                os.kill(pid, signal.SIGCONT); self._note("carried_on", pid, name)
                return {"ok": True, "did": "running again", "line": "%s runs again." % name}
            if str(yes).strip().lower() != "yes":
                who = "I started this job." if r["ours"] else "I did not start this job."
                return {"ok": False, "state": "needs_yes", "line": "Stopping %s ends it for good. %s Say yes to stop it." % (name, who)}
            os.kill(pid, signal.SIGCONT); os.kill(pid, signal.SIGTERM)
            for _ in range(20):
                time.sleep(0.1)
                try: os.kill(pid, 0)
                except OSError: break
                try:
                    if os.waitpid(pid, os.WNOHANG)[0]: break
                except ChildProcessError: pass
            self._note("stopped", pid, name)
            return {"ok": True, "did": "stopped", "line": "I stopped %s." % name}
        return {"ok": False, "line": "Ask me what is slow, or which jobs are frozen."}

    def _note(self, kind, pid, name):
        try:
            with open(CHAIN, "a", encoding="utf-8") as f:
                f.write(json.dumps({"kind": kind, "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "job": pid, "name": name}) + "\n")
        except OSError: pass
