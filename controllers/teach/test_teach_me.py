"""Teach-me checks: one chat becomes a new controller through the shelf's own 'new'. Uses its own home.
Prints N of M; exits 1 unless all pass."""
import importlib.util, json, os, sys, tempfile
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="teach-home-"); os.environ["HOME"] = home; os.environ["USERPROFILE"] = home
os.environ.pop("OPENRAPPTER_MIND", None); os.environ["OPENRAPPTER_OWN_PORT"] = "1"
def load(n, p):
    s = importlib.util.spec_from_file_location(n, p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
m = load("teach_t", os.path.join(HERE, "teach_me.py"))
erg = load("erg_tm", os.path.join(HERE, "..", "teach", "ergonomics.py"))
a = m.TeachMeAgent(); shelf = m.shelf(); res = {}; lines = []
def keep(r): lines.append(r.get("line", "")); return r
p = m.parse("every Friday, sum my receipts")
res["1 reads the job and when"] = p == {"job": "sum my receipts", "when": "every Friday", "verb": "sum", "name": "sum-receipts"}
res["2 reads when at the end too"] = m.parse("remind me to water the plants every Sunday")["when"] == "every Sunday"
r = keep(a.perform("learn", chat="do the thing"))
res["3 an unclear job gets one plain question and makes nothing"] = r["ok"] is False and r["state"] == "question" and r["line"].endswith("?") \
    and not os.path.isdir(os.path.join(home, ".openrappter", "controllers", "do-thing"))
made = []
for chat in ["every Friday, sum my receipts", "every morning, list my calendar for today", "remind me to water the plants every Sunday"]:
    made.append(keep(a.perform("learn", chat=chat)))
res["4 three chats make three controllers"] = all(x["ok"] for x in made) and len({x["name"] for x in made}) == 3
chk = json.loads(shelf.perform(action="shape_check"))
res["5 all three have the standard shape"] = chk["same_shape"] and all(x["name"] not in chk["missing"] for x in made)
ran = [m.run_once(x["name"]) for x in made]
res["6 each one runs once"] = all(x["ok"] for x in ran)
root = os.path.join(home, ".openrappter", "controllers", made[0]["name"])
t = json.load(open(os.path.join(root, "tests.json"))); c = json.load(open(os.path.join(root, "controller.json")))
res["7 tests come from the chat's intent"] = any(x["ask"].get("action") == "sum" for x in t) and any(x["expect"].get("when") == "every Friday" for x in t)
res["8 controller.json carries the line and when"] = c["line"].startswith("Sum your receipts") and c.get("when") == "every Friday"
fr = [json.loads(l) for l in open(os.path.join(root, "chain.jsonl"))]
res["9 a born frame, then a taught frame"] = fr[0]["kind"] == "born" and any(f["kind"] == "taught" and f["chat"] == "every Friday, sum my receipts" for f in fr)
again = keep(a.perform("learn", chat="every Friday, sum my receipts"))
res["10 the same chat again never overwrites"] = again["ok"] and again["name"] != made[0]["name"]
bad = [l for l in lines if l and not erg.check(l)["ok"]]
res["11 every line people read is plain"] = not bad and all(lines)
n = sum(bool(v) for v in res.values()); print(json.dumps({"score": n, "of": len(res), "checks": res, "made": [x.get("name") for x in made], "bad_lines": bad}, indent=1)); sys.exit(0 if n == len(res) else 1)
