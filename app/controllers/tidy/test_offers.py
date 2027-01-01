"""Tidy offers to free space only when the disk is tight, only safe kinds, nothing without a yes, installers to the Trash."""
import atexit, importlib.util, json, os, shutil, sys, tempfile, time
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
home = tempfile.mkdtemp(prefix="offers-home-"); atexit.register(shutil.rmtree, home, True); os.environ["HOME"] = home; os.environ["USERPROFILE"] = home
s = importlib.util.spec_from_file_location("lo", os.path.join(HERE, "lungs.py")); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
m.OFFERS = os.path.join(home, "offers.json"); m.CHAIN = os.path.join(home, "chain.jsonl"); m._in_use = lambda p: False
old = time.time() - 60 * 86400
os.makedirs(os.path.join(home, ".Trash")); open(os.path.join(home, ".Trash", "a.bin"), "wb").write(b"\0" * 3_000_000)
dl = os.path.join(home, "Downloads"); os.makedirs(dl)
for n, age in (("Setup-old.dmg", old), ("Setup-new.dmg", time.time()), ("notes.txt", old)):
    p = os.path.join(dl, n); open(p, "wb").write(b"\0" * 2_000_000); os.utime(p, (age, age))
docs = os.path.join(home, "Documents"); os.makedirs(docs); open(os.path.join(docs, "big.docx"), "wb").write(b"\0" * 9_000_000)
os.environ["OPENRAPPTER_FAKE_FREE_GB"] = str(int(__import__("shutil").disk_usage(home).total / 1e9 * 0.5))
r = m.room(); assert not r["offers"] and "I can free" not in r["line"], r["line"]
os.environ["OPENRAPPTER_FAKE_FREE_GB"] = "5"
r = m.room(); kinds = [o["what"] for o in r["offers"]]
assert "I can free about" in r["line"] and "old-installers" in kinds and (os.name == "nt" or "trash" in kinds), r["line"]
assert all(k in ("trash", "caches", "old-temp", "old-installers", "recycle", "browser-caches") for k in kinds)
assert all(os.path.exists(p) for p in (os.path.join(dl, "Setup-old.dmg"), os.path.join(home, ".Trash", "a.bin"))), "nothing goes before a yes"
assert m.clear("old-installers", "no")["state"] == "needs_yes" and os.path.exists(os.path.join(dl, "Setup-old.dmg"))
c = m.clear("old-installers", "yes")
assert c["ok"] and not os.path.exists(os.path.join(dl, "Setup-old.dmg")), c
if sys.platform == "darwin": assert os.path.exists(os.path.join(home, ".Trash", "Setup-old.dmg")) and "Trash" in c["line"], c
for keep in (os.path.join(dl, "Setup-new.dmg"), os.path.join(dl, "notes.txt"), os.path.join(docs, "big.docx")): assert os.path.exists(keep), keep
print("ok")
