"""Every saved starter reply the app ships passes the plain-words check."""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import ergonomics
root = os.path.join(HERE, "..", "..", "starter", "openrappter-starter.json")
if not os.path.isfile(root): print("0 of 0 (no starter here)"); sys.exit(0)
def walk(x):
    if isinstance(x, dict):
        if x.get("role") == "assistant" and x.get("content"): yield x["content"]
        for v in x.values(): yield from walk(v)
    elif isinstance(x, list):
        for v in x: yield from walk(v)
lines = list(walk(json.load(open(root, encoding="utf-8"))))
bad = [(l[:80], ergonomics.check(l)["flags"][:1]) for l in lines if not ergonomics.check(l)["ok"]]
assert not bad, bad
print("%d of %d starter replies pass" % (len(lines), len(lines)))
