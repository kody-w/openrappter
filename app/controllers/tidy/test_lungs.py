"""Lungs checks. Uses its own home; never touches the real one. Prints N of M; exits 1 unless all pass."""
import importlib.util, json, os, sys, tempfile, time
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="lungs-home-"); os.environ["HOME"] = home; os.environ["USERPROFILE"] = home
def load(n, p):
    s = importlib.util.spec_from_file_location(n, p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
m = load("lungs_t", os.path.join(HERE, "lungs.py")); m.OFFERS = os.path.join(home, "offers.json")
m.CHAIN = os.path.join(home, "chain.jsonl")
erg = load("erg_t", os.path.join(HERE, "..", "teach", "ergonomics.py"))
a = m.LungsAgent(); res = {}; lines = []
def keep(r): lines.append(r.get("line", "")); return r
os.makedirs(os.path.join(home, "Big")); open(os.path.join(home, "Big", "f.bin"), "wb").write(b"x" * 3_000_000)
os.makedirs(os.path.join(home, "Small")); open(os.path.join(home, "Small", "f.txt"), "w").write("x")
# The group this test clears: the Trash on a Mac or Linux, the home's own temp folder on Windows (no per-home Trash there).
G = "old-temp" if os.name == "nt" else "trash"
trash = os.path.join(home, "AppData", "Local", "Temp") if os.name == "nt" else os.path.join(home, ".Trash"); os.makedirs(trash)
open(os.path.join(trash, "old.bin"), "wb").write(b"x" * 2_000_000); _o = time.time() - 30 * 86400; os.utime(os.path.join(trash, "old.bin"), (_o, _o))
r = keep(a.perform("room"))
res["1 room says free and total"] = r["ok"] and r["total_gb"] > 0 and "gigabytes free" in r["line"]
r = keep(a.perform("what_fills", limit_seconds=10))
res["2 what_fills names the biggest folder first"] = r["biggest"][0]["folder"].endswith("Big") and "cleared nothing" in r["line"]
r = keep(a.perform("tidy", limit_seconds=10))
res["3 tidy offers the Trash and deletes nothing"] = any(o["what"] == G for o in r["offers"]) and os.path.exists(os.path.join(trash, "old.bin"))
r = keep(a.perform("clear", what=G))
res["4 clear without a yes is refused"] = r["state"] == "needs_yes" and os.path.exists(os.path.join(trash, "old.bin"))
r = keep(a.perform("clear", what=G, yes="ok sure"))
res["5 only the word yes counts"] = r["state"] == "needs_yes" and os.path.exists(os.path.join(trash, "old.bin"))
r = keep(a.perform("clear", what="Big", yes="yes"))
res["6 a thing never offered is refused"] = r["state"] == "not_offered" and os.path.exists(os.path.join(home, "Big", "f.bin"))
m._in_use = lambda p: False
r = keep(a.perform("clear", what=G, yes="yes"))
res["7 with a yes it clears that one thing only"] = r["ok"] and not os.listdir(trash) and os.path.exists(os.path.join(home, "Big", "f.bin"))
json.dump({"at": time.time() - 2 * 86400, "offers": [{"what": G, "words": "the Trash"}]}, open(m.OFFERS, "w"))
r = keep(a.perform("clear", what=G, yes="yes"))
res["8 an offer older than a day must be looked at again"] = r["state"] == "not_offered"
bad = [l for l in lines if l and not erg.check(l)["ok"]]
res["9 every line people read is plain"] = not bad and all(lines)
shipped = "".join(open(os.path.join(HERE, f), encoding="utf-8").read().lower() for f in os.listdir(HERE) if f.endswith((".py", ".json", ".html", ".jsonl")) and not f.startswith("test_"))
res["10 nothing private in the shipped files"] = not any(w in shipped for w in ["kody", "wildfeuer", "/users/", "airaptr", "secondbrain", "wildhaven", "frame-stream"])
n = sum(bool(v) for v in res.values()); print(json.dumps({"score": n, "of": len(res), "checks": res, "bad_lines": bad}, indent=1)); sys.exit(0 if n == len(res) else 1)
