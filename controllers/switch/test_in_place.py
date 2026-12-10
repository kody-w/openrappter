"""A sign-in read in place: another Brainstem's Copilot sign-in, used for model calls only, asked first, never written.
Prints N of M; exits 1 unless all pass."""
import hashlib, importlib.util, io, json, os, sys, tempfile
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="inplace-home-"); os.environ["HOME"] = home; os.environ["USERPROFILE"] = home
s = importlib.util.spec_from_file_location("sw_ip", os.path.join(HERE, "switch_agent.py")); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
other = os.path.join(home, "other-brainstem", "src", "rapp_brainstem"); os.makedirs(other)
tf = os.path.join(other, ".copilot_token"); json.dump({"access_token": "ghu_fake", "refresh_token": "r"}, open(tf, "w"))
before = (hashlib.sha256(open(tf, "rb").read()).hexdigest(), os.stat(tf).st_mtime, sorted(os.listdir(other)))
for name, j in (("a-local", {"tool": "copilot", "name": "a-local", "kernel_home": os.path.join(home, "k")}),
                ("global", {"tool": "copilot", "name": "global", "read_in_place": tf, "first": True})):
    d = os.path.join(home, ".openrappter", "accounts", "copilot", name); os.makedirs(d); json.dump(j, open(os.path.join(d, "account.json"), "w"))
seen = []
class R(io.BytesIO):
    def __enter__(self): return self
    def __exit__(self, *a): pass
def fake(req, timeout=0):
    seen.append((req.full_url, dict(req.header_items()))); u = req.full_url
    if u.endswith("/v2/token"): return R(json.dumps({"token": "tid=x", "endpoints": {"api": "https://api.example"}}).encode())
    return R(json.dumps({"choices": [{"message": {"content": "blue"}}]}).encode())
m.urllib.request.urlopen = fake
res = {}
res["1 the account marked first is asked first, even over the one used last"] = m.pool()[0]["id"] == "copilot/global"
os.makedirs(os.path.join(home, ".openrappter", "companions", "default"), exist_ok=True)
json.dump({"account": "copilot/a-local"}, open(os.path.join(home, ".openrappter", "companions", "default", "companion.json"), "w"))
r = m.SwitchAgent().perform(action="ask", text="what color is the sky?")
res["2 it answers through the sign-in read in place"] = r.get("answered_by") == "copilot/global" and r["answer"] == "blue"
res["3 the other Brainstem's folder is never written"] = before == (hashlib.sha256(open(tf, "rb").read()).hexdigest(), os.stat(tf).st_mtime, sorted(os.listdir(other)))
res["4 the token is never saved in this home or said"] = not any("ghu_fake" in open(os.path.join(d, f), errors="ignore").read()
    for d, _, fs in os.walk(os.path.join(home, ".openrappter")) for f in fs) and "ghu_fake" not in json.dumps(r)
res["5 it only makes model calls, never a refresh"] = all("/v2/token" in u or "/chat/completions" in u for u, _ in seen) and not any("refresh" in u or "oauth" in u for u, _ in seen)
for k, v in res.items(): print(("ok  " if v else "FAIL") + " " + k)
print("%d of %d" % (sum(res.values()), len(res))); sys.exit(0 if all(res.values()) else 1)
