"""The Photo ability: which photos are meant, what is asked of the Mac, and on a Mac what comes out.
    python3 tests/photo_test.py
"""
import json, os, struct, subprocess, sys, tempfile, types, zlib
sys.dont_write_bytecode = True
os.environ["OPENRAPPTER_HOME"] = home = tempfile.mkdtemp()
base = types.ModuleType("basic_agent"); base.BasicAgent = type("BasicAgent", (), {"__init__": lambda self, name=None, metadata=None: None})
sys.modules["basic_agent"] = base
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "agents"))
import photo_agent as P, read_file_agent as R

raptr = os.path.join(home, "mind", "homes", "me"); lies = os.path.join(home, "given", "filled")
for d in (raptr, lies, os.path.join(home, "Trip", "Day 2")): os.makedirs(d)
open(os.path.join(raptr, "card.json"), "w").write("{}"); os.chdir(raptr)
def png(at, w, h, dot):
    """A field of green with something red where `dot` says (left, top, wide, high)."""
    a, b, c, d = dot; line = lambda y: b"\0" + b"".join(b"\xd0\x20\x20" if a <= x < a + c and b <= y < b + d else b"\x30\x90\x40" for x in range(w))
    part = lambda k, x: struct.pack(">I", len(x)) + k + x + struct.pack(">I", zlib.crc32(k + x))
    open(at, "wb").write(b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + part(b"IDAT", zlib.compress(b"".join(line(y) for y in range(h)))) + part(b"IEND", b""))
trip = os.path.join(home, "Trip"); one = os.path.join(home, "Miro.png")
png(one, 400, 300, (300, 100, 80, 80)); png(os.path.join(trip, "sea.png"), 400, 300, (0, 0, 9, 9)); png(os.path.join(trip, "Day 2", "hill.png"), 300, 400, (0, 0, 9, 9)); png(os.path.join(trip, "Day 2", "road.png"), 800, 300, (0, 0, 9, 9))
open(os.path.join(trip, "bill.pdf"), "w").write("no photo")
json.dump([{"folder": trip, "to": "me"}, {"path": one, "to": "me"}, {"path": os.path.join(home, "x.png"), "to": "other"}], open(os.path.join(home, "mind", "given.json"), "w"))

names, handed = P.theirs(R)
assert [os.path.basename(p) for p in handed] == ["Miro.png", "sea.png", "hill.png", "road.png"], handed
assert all(names[n] == os.path.join(trip, "Day 2", "hill.png") for n in ("hill.png", "hill", "day 2/hill.png", "trip/day 2/hill.png")) and "x.png" not in names and "bill" not in names
assert [P.shape(s) for s in ("Square", "4:5", "16 x 9", "0:1", "1:50", "blob", None)] == [1.0, 0.8, 16 / 9, None, None, None, None]
make = lambda **k: json.loads(P.PhotoAgent().perform(**k))
if not os.environ.get("OPENRAPPTER_BIN"):
    r = make(photos=["Miro"], shape="square"); assert r["status"] == "error" and not os.listdir(lies), r
    sys.exit(0)

def dots(name):
    """(wide, high, dot at x, y as red > green)."""
    to = os.path.join(home, "look.bmp"); subprocess.run(["/usr/bin/sips", "-s", "format", "bmp", os.path.join(lies, name), "--out", to], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    b = open(to, "rb").read(); at, w, h, deep = struct.unpack("<I", b[10:14])[0], *struct.unpack("<ii", b[18:26]), b[28] // 8; line = (w * deep + 3) // 4 * 4
    return w, abs(h), lambda x, y: tuple(b[at + (y if h < 0 else h - 1 - y) * line + x * deep:][:deep])
before = open(one, "rb").read()
# Cut around what stands out, or at the side they name; a part of it; turned; no dot too few.
r = make(photos=["Miro"], shape="square"); w, h, d = dots(r["made"]); assert (w, h) == (300, 300) and r["made"] == "Miro.jpg" and d(240, 140) != d(20, 20), r
r = make(photos=["Miro.png"], shape="square", keep="left"); w, h, d = dots(r["made"]); same = lambda a, b: all(abs(x - y) < 12 for x, y in zip(a, b)); assert (w, h) == (300, 300) and same(d(240, 140), d(20, 20)) and r["made"] == "Miro 2.jpg", r
r = make(photos=["Miro"], part=[75, 100 / 3, 95, 60], long_side=40, name="Red"); w, h, d = dots("Red.jpg"); red = d(20, 20); assert w == 40 and same(red, d(5, 5)), r
r = make(photos=["Miro"], turn="right", name="Turned"); w, h, d = dots("Turned.jpg"); assert (w, h) == (300, 400) and same(d(160, 340), red) and not same(d(160, 60), red), r
# Lighter is lighter, black and white has no colour, words are written, and something that is not there is said.
r = make(photos=["Miro"], light=0.5, name="Light"); assert sum(dots("Light.jpg")[2](20, 20)) > sum(dots("Miro.jpg")[2](20, 20)) + 60, r
r = make(photos=["Miro"], color="black and white", words="Happy birthday, Ben!", name="Words"); w, h, d = dots("Words.jpg"); grey = d(20, 20); assert (w, h) == (400, 300) and max(grey[:3]) - min(grey[:3]) < 8 and any(min(d(x, y)[:3]) > 235 for x in range(60, 340, 2) for y in range(230, 285, 2)), r
r = make(photos=["Miro"], words="Ben", where="under", name="Under"); w, h, d = dots("Under.jpg"); assert w == 400 and 320 < h < 400 and min(d(5, h - 5)[:3]) > 250 and same(d(20, 290), d(20, 20)), r
r = make(photos=["Miro"], better=True, background="blur", name="B"); assert r["status"] == "success" or "stands clearly in front" in r["message"], r
# Several as one: all of them whole, the folder's own too, made anew each time.
r = make(photos=["*"], collage=True, words="For Rose"); w, h, d = dots(r["made"]); assert r["made"] == "Collage.jpg" and r["about"][0]["photos in it"] == 4 and 0.9 < w / h < 1.9 and min(d(5, 5)[:3]) > 250, r
r = make(photos=["trip/sea.png", "road"], collage=True, shape="tall"); w, h, d = dots(r["made"]); assert r["made"] == "Collage 2.jpg" and h > w * 0.8, r
r = make(photos=["sea", "hill"], shape="4:5"); assert r["made"] == ["sea.jpg", "hill.jpg"] and dots("hill.jpg")[:2] == (300, 375), r
# Words alone, for a chat: all of it on the picture, however much it is.
r = make(words="\U0001f9c1\n# Bake Sale!\nSaturday, January 23\n10:00 to 14:00\n\nEverybody bakes one cake", mood="fresh", name="Invitation"); w, h, d = dots("Invitation.jpg"); assert (w, h) == (1280, 1600) and d(3, 3) != d(1270, 1590) and not r.get("not done"), r
seen = subprocess.run([os.environ["OPENRAPPTER_BIN"], "--words-in", os.path.join(lies, "Invitation.jpg")], stdout=subprocess.PIPE).stdout.decode(); assert "Bake Sale" in seen and "#" not in seen and "Everybody bakes one cake" in seen, seen
# With one photo and a mood: the photo above, whole in its colors, and the color of the mood where the words stand.
r = make(photos=["hill"], words="Ana turns 9!\nSaturday at 3", mood="night", name="Party"); w, h, d = dots("Party.jpg"); assert (w, h) == (1280, 1600) and d(640, 60)[1] > 120 and max(d(20, 1590)) < 110 and not r.get("not done"), (r, d(640, 60), d(20, 1590))
r = make(photos=["hill"], words="Ana turns 9!", mood="paper", color="black and white", name="Quiet"); w, h, d = dots(r["made"]); assert max(d(640, 60)) - min(d(640, 60)) < 12 and sorted(f for f in os.listdir(lies) if f.startswith("First")) == [], "the photo is changed first, and that step leaves no file: %s" % (d(640, 60),)
def bright(name): w, h, d = dots(name); return sum(min(d(x, y)) > 225 for x in range(0, w, 3) for y in range(0, h, 3))
make(photos=["hill"], words="Summer", name="Usual"); make(photos=["hill"], words="Summer", size="small", name="Little"); assert 0 < bright("Little.jpg") * 2 < bright("Usual.jpg"), (bright("Little.jpg"), bright("Usual.jpg"))
r = make(words="\n".join("Line %d of many, with some more words in it" % n for n in range(20)), shape="square"); w, h, d = dots(r["made"]); assert (w, h) == (1600, 1600), r
had = set(os.listdir(lies))
for bad in (dict(photos=["nobody"], better=True), dict(photos=["Miro"]), dict(photos=["Miro"], shape="blob"), dict(photos=["Miro"], collage=True), dict(photos=["Miro"], part=[50, 0, 20, 100]), dict(photos=["Miro"], light="much"), dict(photos=["Miro"], color="pink"), dict(photos=["Miro"], words="x" * 301)):
    r = make(**bad); assert r["status"] == "error", (bad, r)
broken = os.path.join(trip, "broken.jpg"); open(broken, "w").write("no photo"); r = make(photos=["broken", "sea"], better=True); assert r["made"] == "sea 2.jpg" and "broken.jpg is no picture" in r["not done"][0], r
r = make(photos=["broken", "sea"], collage=True); assert r["status"] == "error" and "broken.jpg is no picture" in r["message"], r
assert set(os.listdir(lies)) - had == {"sea 2.jpg"} and open(one, "rb").read() == before
