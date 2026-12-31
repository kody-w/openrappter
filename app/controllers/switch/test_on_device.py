"""Set-one-up checks, with no download and no network: the parts that touch the outside are stand-ins.
The real install is proven separately on a spare computer. Prints N of M; exits 1 unless all pass."""
import importlib.util, json, os, sys, tempfile, time
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="sou-home-"); os.environ["HOME"] = home; os.environ["USERPROFILE"] = home
def load(n, p):
    s = importlib.util.spec_from_file_location(n, p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
m = load("sou_t", os.path.join(HERE, "on_device.py")); m.STATE = os.path.join(home, "state.json")
erg = load("erg_s", os.path.join(HERE, "..", "teach", "ergonomics.py"))
a = m.SetOneUpAgent(); res = {}; lines = []; did = []
def keep(r): lines.append(r.get("line", "")); return r
m.memory_gb = lambda: 16.0; m.free_gb = lambda: 50.0; m.ollama_path = lambda: None; m.serving = lambda: False; m.models_here = lambda: []
m.install = lambda: did.append("install") or True; m.serve = lambda: did.append("serve") or True
m.pull = lambda name, wait=False: did.append("pull " + name) or True
res["1 picks a small helper that fits the memory"] = [m.pick(g)["name"] if m.pick(g) else None for g in (2, 4, 8, 16, 64)] == [None, "qwen2.5:0.5b", "llama3.2:1b", "llama3.2:3b", "llama3.2:3b"]
r = keep(a.perform("check"))
res["2 check says what fits and the download size first"] = r["ok"] and r["fits"] == "llama3.2:3b" and "download" in r["line"] and r["download_gb"] > 0
r = keep(a.perform("start"))
res["3 start without a yes downloads nothing"] = r["state"] == "needs_yes" and not did and "download" in r["line"]
m.free_gb = lambda: 1.0; r = keep(a.perform("start", yes="yes"))
res["4 not enough free room: it stops and says so"] = r["ok"] is False and not did
m.free_gb = lambda: 50.0; r = keep(a.perform("start", yes="yes"))
res["5 with a yes it installs, starts and gets the helper"] = r["ok"] and did == ["install", "serve", "pull llama3.2:3b"]
m.ollama_path = lambda: "/x/ollama"; m.serving = lambda: True; m.models_here = lambda: ["llama3.2:3b"]
r = keep(a.perform("check"))
res["6 check sees it ready"] = r["ready"] and r["fits"] == "llama3.2:3b"
calls = []
def fake_post(path, body, timeout=300):
    calls.append(body)
    if len(calls) == 1: return {"message": {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": "recall", "arguments": {}}}]}}
    return {"message": {"role": "assistant", "content": "Green."}}
m._post = fake_post; m.NOTES = os.path.join(home, "notes.json"); m.run_tool("remember", {"fact": "favorite color is green"})
r = a.perform("use", text="What is my favorite color?")
res["7 use sends the ask and returns the answer with seconds"] = r["ok"] and r["answer"] == "Green." and r["seconds"] >= 0
res["7b the helper uses its own tools: it read the notebook before answering"] = r["tools_used"] == ["recall"] and "green" in calls[1]["messages"][-1]["content"]
res["7c the clock tool tells the real time"] = time.strftime("%H:") in m.run_tool("now", {})
json.dump({}, open(m.STATE, "w")); m.memory_gb = lambda: 0.0
res["7d a helper already here is used even when memory cannot be read and the notes were lost"] = a._look()[5] is True
m.memory_gb = lambda: 16.0; m._save(helper="llama3.2:3b")
r = keep(a.perform("remove"))
res["8 remove needs a yes"] = r["state"] == "needs_yes"
m._delete = lambda name: did.append("rm " + name) or True; m.stop_server = lambda: did.append("stop") or True
r = keep(a.perform("remove", yes="yes"))
res["9 with a yes it removes the helper"] = r["ok"] and "rm llama3.2:3b" in did
m.memory_gb = lambda: 2.0; m.ollama_path = lambda: None; m.models_here = lambda: []; m.serving = lambda: False
r = keep(a.perform("check"))
res["10 too little memory: it says so plainly"] = r["fits"] is None and r["line"]
bad = [l for l in lines if l and not erg.check(l)["ok"]]
res["11 every line people read is plain"] = not bad and all(lines) and not any(" AI" in l or "model" in l.lower() for l in lines)
shipped = "".join(open(os.path.join(HERE, f), encoding="utf-8").read().lower() for f in os.listdir(HERE) if f.endswith((".py", ".json", ".html", ".jsonl")) and not f.startswith("test_"))
res["12 nothing private in the shipped files"] = not any(w in shipped for w in ["kody", "wildfeuer", "/users/", "airaptr", "rappterone", "freetier"])
n = sum(bool(v) for v in res.values()); print(json.dumps({"score": n, "of": len(res), "checks": res, "bad_lines": bad}, indent=1)); sys.exit(0 if n == len(res) else 1)
