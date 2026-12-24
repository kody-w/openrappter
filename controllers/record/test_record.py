"""Record checks in a home of their own. Prints N of M; exits 1 unless all pass."""
import importlib.util, json, os, sys, tempfile, time
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="record-home-"); os.environ["HOME"] = home; os.environ["USERPROFILE"] = home
def load(n, p):
    s = importlib.util.spec_from_file_location(n, p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
m = load("rec_t", os.path.join(HERE, "record_agent.py")); erg = load("erg_r", os.path.join(HERE, "..", "teach", "ergonomics.py"))
a = m.RecordAgent(); res = {}; lines = []
def keep(r): lines.append(r.get("line", "")); return r
c = os.path.join(home, ".openrappter", "controllers", "sample"); os.makedirs(os.path.join(c, "versions", "1"))
json.dump({"name": "sample"}, open(os.path.join(c, "controller.json"), "w"))
now = time.strftime("%Y-%m-%dT%H:%M:%S")
open(os.path.join(c, "chain.jsonl"), "w").write("\n".join(json.dumps(x) for x in [
    {"kind": "born", "at": now}, {"kind": "taught", "at": now, "job": "sum my receipts"}, {"kind": "ran", "at": now}]) + "\n")
V = 'class SampleAgent:\n    def perform(self, **k): return {"ok": True, "v": %d}\n'
open(os.path.join(c, "versions", "1", "sample_agent.py"), "w").write(V % 1); open(os.path.join(c, "sample_agent.py"), "w").write(V % 2)
json.dump({"why": "The factory version."}, open(os.path.join(c, "versions", "1", "note.json"), "w"))
r = keep(a.perform("today"))
res["1 today counts runs and lessons"] = len(r["runs"]) == 1 and "sum my receipts" in r["line"]
r = keep(a.perform("replay", text="sample v1"))
res["2 replay v1 shows the kept version"] = r["ok"] and r["version"] == 1 and "factory" in r["line"]
res["3 an old version is callable"] = a.perform("call", text="sample v1")["v"] == 1
r = keep(a.perform("export", text="sample"))
res["4 export writes one file with frames and versions"] = r["ok"] and sum(1 for _ in open(r["file"])) == 4
r = keep(a.perform("replay", text="nothing v1"))
res["5 an unknown name gets a plain answer"] = r["ok"] is False
day = time.strftime("%Y-%m-%d"); rd = os.path.join(home, ".openrappter", "record"); os.makedirs(rd)
pg = os.path.join(home, "page.html"); open(pg, "w").write("<html><style>b{}</style><h1>Your Saturday</h1><p>Dentist at 3</p></html>")
open(os.path.join(rd, day + ".jsonl"), "w").write("\n".join(json.dumps(x) for x in [
    {"time": day + "T08:00:00-05:00", "who": "you", "what": "tidied", "kind": "tidy"},
    {"time": day + "T08:10:00-05:00", "who": "openrappter", "what": "Showed you a page: Your Saturday", "kind": "screen", "refs": [pg]}]) + "\n")
r = keep(a.perform("screen"))
res["7 screen replays only pages shown on the tray, with what was on them"] = r["count"] == 1 and "Dentist at 3" in r["shown"][0]["text"] and "b{}" not in r["shown"][0]["text"] and "08:10" in r["line"]
r = keep(a.perform("forget_screen"))
res["8 forget_screen takes the pages back; the record keeps only that one was shown"] = not os.path.exists(pg) and "taken back" in a.perform("screen")["shown"][0]["text"]
bad = [l for l in lines if l and not erg.check(l)["ok"]]
res["6 every line people read is plain"] = not bad and all(lines)
n = sum(bool(v) for v in res.values()); print(json.dumps({"score": n, "of": len(res), "checks": res, "bad_lines": bad}, indent=1)); sys.exit(0 if n == len(res) else 1)
