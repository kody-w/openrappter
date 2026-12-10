"""Switch checks with stand-ins for every outside answer. Prints N of M; exits 1 unless all pass."""
import importlib.util, json, os, sys, tempfile
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="switch-home-"); os.environ["HOME"] = home; os.environ["USERPROFILE"] = home
def load(n, p):
    s = importlib.util.spec_from_file_location(n, p); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
m = load("sw_t", os.path.join(HERE, "switch_agent.py")); m.CHOICE = os.path.join(home, "choice.json")
erg = load("erg_sw", os.path.join(HERE, "..", "teach", "ergonomics.py"))
a = m.SwitchAgent(); res = {}; lines = []
def keep(r): lines.append(r.get("line", "")); return r
m.here = lambda: {"copilot": True, "claude": False, "on-device": True}
res["1 Copilot answers first by default"] = keep(a.perform("which"))["assistant"] == "copilot"
res["2 picking one that is not here is refused"] = keep(a.perform("pick", assistant="claude"))["state"] == "not_here"
m._usage = lambda: (40.0, "free_limited_copilot")
res["3 Free plan: no switching between Copilot's helpers"] = keep(a.perform("pick", assistant="copilot", copilot_helper="x"))["state"] == "free_plan"
m.ASK.update({"copilot": lambda t: "from copilot", "on-device": lambda t: "from this computer"})
r = keep(a.perform("ask", text="hi"))
res["4 asks go to the chosen one"] = r["answered_by"] == "copilot" and not r["fell_back"]
m._usage = lambda: (100.0, "free_limited_copilot")
r = keep(a.perform("ask", text="hi"))
res["5 free help used up: it falls back to this computer on its own"] = r["answered_by"] == "on-device" and r["fell_back"] and "ran out" in r["line"]
r = keep(a.perform("ask", text="hi", on_device=True)); res["5b on_device sends it straight to this computer"] = r["answered_by"] == "on-device" and not r["fell_back"]
m._usage = lambda: (50.0, ""); m.ASK["copilot"] = lambda t: "Sorry, you have exceeded your quota."
r = keep(a.perform("ask", text="hi"))
res["6 a limit reply also falls back, and the line says why truthfully"] = r["answered_by"] == "on-device" and "did not answer" in r["line"]
r = keep(a.perform("pick", assistant="on-device"))
res["7 pick sticks"] = r["ok"] and a.perform("which")["assistant"] == "on-device"
import http.server, threading
class Mind(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self): self.send_response(200); self.end_headers(); self.wfile.write(b"{}")
    def do_POST(self):
        b = json.loads(self.rfile.read(int(self.headers["Content-Length"]))); self.server.got.append(b)
        out = json.dumps({"response": "Sorry, you have exceeded your quota." if self.server.out else "from " + self.server.tag}).encode()
        self.send_response(200); self.end_headers(); self.wfile.write(out)
def mind(tag, out=False):
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Mind); s.tag, s.got, s.out = tag, [], out
    threading.Thread(target=s.serve_forever, daemon=True).start(); return s
A, B = mind("a"), mind("b")
for n, srv in (("a", A), ("b", B)):
    d = os.path.join(home, ".openrappter", "accounts", "copilot", n); os.makedirs(d)
    json.dump({"tool": "copilot", "name": n, "mind_url": "http://127.0.0.1:%d" % srv.server_address[1]}, open(os.path.join(d, "account.json"), "w"))
r = a.perform("ask", text="one", companion="me", account="copilot/a")
res["9 an account in the pool answers and the turn is kept"] = r["answered_by"] == "copilot/a"
A.out = True; r = keep(a.perform("ask", text="two", companion="me"))
res["10 used up: it moves to the next account with no lost turn and says so"] = r["answered_by"] == "copilot/b" and r["line"].startswith("I switched to your other account") and "one" in json.dumps(B.got[-1])
B.out = True; m.ask_on_device = lambda t: "from this computer"
r = keep(a.perform("ask", text="three", companion="me"))
res["11 both used up: the helper on this computer answers"] = r["answered_by"] == "on-device"
chat = open(os.path.join(home, ".openrappter", "companions", "me", "chat.jsonl")).read()
res["12 the companion's chat names which account answered each turn"] = all(w in chat for w in ('"copilot/a"', '"copilot/b"', '"on-device"'))
A.out = True; B.out = False; json.dump({"tool": "copilot", "name": "a", "mind_url": "http://127.0.0.1:%d" % A.server_address[1]}, open(os.path.join(home, ".openrappter", "accounts", "copilot", "a", "account.json"), "w"))
for d in ("a", "b"):
    j = os.path.join(home, ".openrappter", "accounts", "copilot", d, "account.json"); x = json.load(open(j)); x.pop("tripped_until", None); json.dump(x, open(j, "w"))
m.ask_on_device = lambda t: None
n0 = len(A.got); a.perform("ask", text="four", companion="me", account="copilot/a"); n1 = len(A.got); a.perform("ask", text="five", companion="me", account="copilot/a")
res["12b a used-up account is tripped until its reset and not asked again"] = n1 == n0 + 1 and len(A.got) == n1 and "tripped_until" in json.load(open(os.path.join(home, ".openrappter", "accounts", "copilot", "a", "account.json")))
r = keep(a.perform("swap", companion="me")); res["13 'my other account' picks the next one"] = r["ok"] and r["account"] in ("copilot/a", "copilot/b")
A.shutdown(); B.shutdown()
bad = [l for l in lines if l and not erg.check(l)["ok"]]
res["8 every line people read is plain"] = not bad and all(lines)
n = sum(bool(v) for v in res.values()); print(json.dumps({"score": n, "of": len(res), "checks": res, "bad_lines": bad}, indent=1)); sys.exit(0 if n == len(res) else 1)
