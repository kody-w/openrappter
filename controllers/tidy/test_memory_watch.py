"""Memory-watch checks: real jobs it starts itself, never anything else. Prints N of M; exits 1 unless all pass."""
import importlib.util, json, os, signal, subprocess, sys, tempfile, time
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
def load(n, p):
    s = importlib.util.spec_from_file_location(n, p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
m = load("mw_t", os.path.join(HERE, "memory_watch.py"))
m.CHAIN = os.path.join(tempfile.mkdtemp(), "chain.jsonl")
erg = load("erg_m", os.path.join(HERE, "..", "teach", "ergonomics.py"))
a = m.MemoryWatchAgent(); res = {}; lines = []
def keep(r): lines.append(r.get("line", "")); return r
if os.name == "nt":
    r = keep(a.perform("slow"))
    res["1 on Windows it says plainly that it cannot look yet"] = r["ok"] is False and r["line"]
else:
    PS = ("  1     0 S  0.0  1000 root /sbin/launchd\n"
          "200     1 S 90.0 90000 me /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --x\n"
          "300     1 S  1.0 10000 me /Applications/OpenRappter.app/Contents/MacOS/openrappter\n"
          "301   300 T  0.0 50000 me python3 job.py\n"
          "400     1 T  0.0 20000 me /usr/bin/other-tool\n")
    rows = m.parse_ps(PS)
    res["1 reads who started each job"] = [r["ours"] for r in rows] == [False, False, True, True, False]
    res["2 names the busiest job in plain words"] = m.busiest_line(rows).startswith("Google Chrome is working hardest")
    res["2b a job name with underscores still reads plainly"] = erg.check(m.busiest_line(m.parse_ps("9 1 S 99.0 10 me /usr/libexec/mds_stores\n")))["ok"]
    xpc = m.busiest_line(m.parse_ps("9 1 S 99.0 10 me /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent\n"))
    res["2c a helper named like an app ID reads plainly"] = xpc.startswith("Web Content is working hardest") and erg.check(xpc)["ok"]
    dlp = m.busiest_line(m.parse_ps("9 1 S 99.0 10 me /Library/x/com.microsoft.dlp.daemon.app/Contents/MacOS/com.microsoft.dlp.daemon\n"))
    res["2d an app named like an app ID reads plainly"] = dlp.startswith("Microsoft's helper is working hardest") and erg.check(dlp)["ok"]
    res["3 lists frozen jobs only"] = [r["pid"] for r in m.frozen_rows(rows)] == [301, 400]
    job = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(120)"]); time.sleep(0.3)
    os.kill(job.pid, signal.SIGSTOP); time.sleep(0.3)
    r = keep(a.perform("frozen"))
    res["4 a real frozen job is seen"] = any(x["pid"] == job.pid for x in r["frozen"])
    r = keep(a.perform("carry_on", job=job.pid)); time.sleep(0.3)
    res["5 carry on lets it run again"] = r["ok"] and not any(x["pid"] == job.pid for x in a.perform("frozen")["frozen"])
    r = keep(a.perform("stop", job=job.pid))
    res["6 stop without a yes is refused and the job lives"] = r["state"] == "needs_yes" and job.poll() is None
    r = keep(a.perform("stop", job=1, yes="yes"))
    res["7 never stops a job owned by the system"] = r["ok"] is False and r["state"] == "not_yours"
    r = keep(a.perform("stop", job=os.getpid(), yes="yes"))
    res["8 never stops the app or this check itself"] = r["ok"] is False
    r = keep(a.perform("stop", job=job.pid, yes="yes")); time.sleep(0.5)
    res["9 with a yes it stops that one job"] = r["ok"] and job.poll() is not None
    r = keep(a.perform("slow"))
    res["10 slow gives one plain line"] = r["ok"] and r["line"]
    if job.poll() is None: job.kill()
bad = [l for l in lines if l and not erg.check(l)["ok"]]
res["11 every line people read is plain"] = not bad and all(lines)
shipped = "".join(open(os.path.join(HERE, f), encoding="utf-8").read().lower() for f in os.listdir(HERE) if f.endswith((".py", ".json", ".html", ".jsonl")) and not f.startswith("test_"))
res["12 nothing private in the shipped files"] = not any(w in shipped for w in ["kody", "wildfeuer", "/users/", "airaptr", "secondbrain", "wildhaven", "busy-gate"])
n = sum(bool(v) for v in res.values()); print(json.dumps({"score": n, "of": len(res), "checks": res, "bad_lines": bad}, indent=1)); sys.exit(0 if n == len(res) else 1)
