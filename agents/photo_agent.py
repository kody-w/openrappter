"""Photos put right: cut to a shape, turned, set level, lighter, black and white, the background away, words on them, or several laid
out as one picture. Everything happens on this Mac (native/Photo.swift) and always makes a new picture; theirs stay as they are.
"""
import importlib.util
import json
import os
import re
import subprocess

try:
    from agents.basic_agent import BasicAgent
except ImportError:
    from basic_agent import BasicAgent

PHOTOS = (".jpg", ".jpeg", ".png", ".heic", ".heif", ".tif", ".tiff", ".webp", ".gif", ".bmp")
SHAPES = {"square": 1.0, "wide": 16 / 9, "tall": 9 / 16, "profile": 1.0, "phone": 9 / 16, "landscape": 4 / 3, "portrait": 3 / 4}
COLORS = ("black and white", "warmer", "cooler", "stronger", "paler", "old")
MOODS = ("warm", "sunny", "fresh", "sky", "rose", "night", "paper")
MANY, LAID = 60, 40


def beside(name):
    """The ability in the file beside this one, for what it knows."""
    spec = importlib.util.spec_from_file_location("openrappter_" + name[:-3], os.path.join(os.path.dirname(os.path.abspath(__file__)), name))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def theirs(reader):
    """Every photo they handed over, those in the folders they named, and those made here: by all the names one may use."""
    names, order = {}, []

    def add(path, *also):
        if path.lower().endswith(PHOTOS) and path not in order:
            order.append(path)
            base = os.path.basename(path)
            for n in also + (base, os.path.splitext(base)[0]):
                names.setdefault(n.lower(), path)

    handed = []
    for n, p in reader.given():
        made = os.path.basename(os.path.dirname(p)) == "filled"
        add(p, n)
        if not made and p in order:
            handed.append(p)
    for d in reader.folders():
        top, few = os.path.basename(d), []
        for at, dirs, files in os.walk(d):
            deep = os.path.relpath(at, d).count(os.sep) + 1 if at != d else 0
            dirs[:] = sorted(x for x in dirs if not x.startswith(".")) if deep < 3 else []
            few += [os.path.join(at, f) for f in sorted(files) if not f.startswith(".") and f.lower().endswith(PHOTOS)]
            if len(few) > 3000:
                break
        for p in few:
            inside = os.path.relpath(p, d).replace(os.sep, "/")
            add(p, inside, top + "/" + inside)
        handed += few
    folder = os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.expanduser("~/.openrappter"), "given", "filled")
    for n in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        add(os.path.join(folder, n))
    return names, handed


def shape(word):
    """A shape as wide / high, or None."""
    word = str(word or "").strip().lower()
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(?::|x|/|by|\u00d7)\s*(\d+(?:\.\d+)?)", word)
    r = float(m.group(1)) / float(m.group(2)) if m and float(m.group(2)) else SHAPES.get(word)
    return r if r and 0.1 < r < 10 else None


class PhotoAgent(BasicAgent):
    def __init__(self):
        self.name = "Photo"
        self.metadata = {
            "name": self.name,
            "description": (
                "Change photos the person gave you, make one picture of several (a collage), or a picture of words alone (an invitation, a greeting, a notice for a chat group). Cut to a shape, turn, set level, lighter or darker, better on the whole, black and white, take the background away, words on them, all in one call when they want more than one thing. "
                "It makes new pictures, theirs stay. They stand under your answer, so give no path. You are shown the result: look at it, and when it is not what they asked for, call again with other values. "
                "It can't paint: nothing new comes into a photo and no single thing is wiped out of it. For smaller files or a JPG of an iPhone photo use MakeFile (jpg)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "photos": {"type": "array", "items": {"type": "string"}, "description": "Their names, as you know them, also of those in a folder they named; one made here before too. [\"*\"] is all they gave. For a collage: in the order they shall stand. Left out: a picture of `words` alone."},
                    "mood": {"type": "string", "enum": list(MOODS), "description": "Colors of a picture of words alone. With one photo and `words`: an invitation, a greeting or a notice with their photo; it fills the upper part and runs out into this color, and the words stand under it, hiding nothing. Take that for every invitation with a photo."},
                    "collage": {"type": "boolean", "description": "All of them as one picture, each whole. `words` stand under it then, `shape` is that of the whole (landscape when left out)."},
                    "shape": {"type": "string", "description": "Cut to square, 4:5, 16:9, 3:2, 9:16 ... It keeps the faces, else what draws the eye. square for a profile."},
                    "keep": {"type": "string", "enum": ["left", "right", "top", "bottom", "middle"], "description": "With shape or mood: the side of the photo to keep, only when they say so or the cut was wrong."},
                    "part": {"type": "array", "items": {"type": "number"}, "description": "Cut out this part: left, top, right, bottom, each from 0 to 100 of the picture. To cut something off at an edge or to come closer to one thing you saw."},
                    "turn": {"type": "string", "enum": ["right", "left", "over", "mirror"], "description": "A quarter clockwise, a quarter against it, upside down, or left and right changed over."},
                    "level": {"type": "boolean", "description": "Set a leaning horizon straight."},
                    "better": {"type": "boolean", "description": "Light and colors as a good photo app would set them by itself. For \"make it nicer\"."},
                    "light": {"type": "number", "description": "-1 to 1: 0.3 is a little lighter, 0.6 much."},
                    "color": {"type": "string", "enum": list(COLORS)},
                    "background": {"type": "string", "enum": ["none", "white", "blur"], "description": "What stands behind the person or the thing in front: gone (see-through), white, or out of focus."},
                    "words": {"type": "string", "description": "To stand on the photo, or under a collage. Only what they want to read there. For a picture of words alone, short lines: an emoji alone on a line stands large, the first line of words is the title."},
                    "where": {"type": "string", "enum": ["bottom", "top", "middle", "under"], "description": "Where on the photo the words stand: where they hide nothing. When they would hide something anywhere: under, on a white band of their own."},
                    "size": {"type": "string", "enum": ["small", "large"], "description": "Of the words on a photo, only when they say so or it came out wrong."},
                    "long_side": {"type": "integer", "description": "At most so many dots long, when they name a size (a profile: 1080)."},
                    "name": {"type": "string", "description": "What the new picture is called."},
                },
                "required": [],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def asked(self, kwargs, form=None):
        """What shall be done with a photo, as native/Photo.swift takes it, or the words that say what is wrong."""
        what = {"keep": str(kwargs.get("keep") or "")}
        if form:
            what["shape"] = form
        for k in ("level", "better"):
            if str(kwargs.get(k)).lower() == "true":
                what[k] = True
        for k, allowed in (("turn", ("right", "left", "over", "mirror")), ("background", ("none", "white", "blur"))):
            if str(kwargs.get(k) or "").lower() in allowed:
                what[k] = str(kwargs[k]).lower()
        color = str(kwargs.get("color") or "").lower()
        if color:
            if color not in COLORS:
                return "Colors: %s." % ", ".join(COLORS)
            what["colour"] = {"stronger": "strong", "paler": "pale"}.get(color, color)
        try:
            if kwargs.get("light") not in (None, ""):
                what["light"] = max(-1.0, min(1.0, float(kwargs["light"])))
            if kwargs.get("long_side"):
                what["long"] = max(16, min(6000, int(kwargs["long_side"])))
            part = kwargs.get("part")
            part = [float(x) for x in (json.loads(part) if isinstance(part, str) else part)] if part else None
        except (TypeError, ValueError):
            return "Give light, long_side and part as numbers."
        if part:
            if len(part) != 4 or not (0 <= part[0] < part[2] <= 100 and 0 <= part[1] < part[3] <= 100):
                return "part is left, top, right, bottom, each from 0 to 100."
            what["part"] = part
        return what

    def perform(self, **kwargs):
        self.pictures = []
        sorry = lambda words: json.dumps({"status": "error", "message": words}, ensure_ascii=False)
        try:
            reader, maker = beside("read_file_agent.py"), beside("make_file_agent.py")
        except Exception:
            return sorry("A part of me is missing. Close me and open me again.")
        if not maker.program():
            return sorry("I can do that only on a Mac for now.")
        want = kwargs.get("photos")
        try:
            want = json.loads(want) if isinstance(want, str) and want.strip().startswith("[") else want
        except ValueError:
            pass
        want = [str(w).strip() for w in (want if isinstance(want, list) else [want] if want else []) if str(w).strip()]
        names, handed = theirs(reader)
        whole = str(kwargs.get("collage")).lower() == "true"
        text = str(kwargs.get("words") or "").strip()
        drawn = bool(text) and not want and not whole
        if drawn:
            paths = [None]
        elif want in (["*"], []):
            paths = handed
        else:
            heard = {reader.plain(n): p for n, p in reversed(list(names.items()))}   # with another apostrophe or umlaut too
            found = [names.get(w.lower()) or heard.get(reader.plain(w)) for w in want]
            missing = [w for w, p in zip(want, found) if not p]
            if missing:
                return sorry("I have no photo called %s. There are: %s." % ("; ".join(missing)[:200], "; ".join(os.path.basename(p) for p in handed[:60]) or "none; they can drop one on the window"))
            paths = found
        if not paths:
            return sorry("They have not given you a photo yet. They can drop one on the window or paste it.")
        if text and kwargs.get("mood") and not whole and len(paths) == 1:   # an invitation with their photo
            drawn = True
        if len(text) > (900 if drawn else 300):
            return sorry("That is too much to stand on a picture. Keep it under %d letters." % (900 if drawn else 300))
        form = shape(kwargs.get("shape"))
        if kwargs.get("shape") and not form:
            return sorry("Say the shape like square, 4:5 or 16:9.")
        first = None
        if drawn:
            mood = str(kwargs.get("mood") or "warm").lower()
            before = self.asked(kwargs) if paths[0] else {}   # a photo paler, turned or lighter first, then the words under it
            if isinstance(before, str):
                return sorry(before)
            if before.get("background") == "none":
                before["background"] = "white"
            first = before if set(before) - {"keep"} else None
            jobs = [({"poster": re.sub(r"(?m)^\s*#+\s*|\*\*", "", text.replace("\r", "")), "shape": form or 0.8, "mood": mood if mood in MOODS else "warm", **({"photo": paths[0], "keep": before["keep"]} if paths[0] else {})}, kwargs.get("name") or "Picture", "jpg")]
        elif whole:
            if not 2 <= len(paths) <= LAID:
                return sorry("A collage takes 2 to %d photos, and these are %d. %s" % (LAID, len(paths), "Choose the best with them." if len(paths) > LAID else ""))
            jobs = [({"photos": paths, "shape": form or 1.4, "words": text}, kwargs.get("name") or "Collage", "jpg")]
        else:
            if len(paths) > MANY:
                return sorry("At most %d at once, and these are %d." % (MANY, len(paths)))
            what = self.asked(kwargs, form)
            if isinstance(what, str):
                return sorry(what)
            what.update({"words": text, "where": str(kwargs.get("where") or "bottom"), "big": {"small": 0.45, "large": 1.5}.get(str(kwargs.get("size") or "").lower(), 1)})
            if not text and not set(what) - {"words", "where", "keep", "big"}:
                return sorry("Say what shall be done with it.")
            clear = what.get("background") == "none"
            jobs = [(dict(what, photo=p), kwargs.get("name") if len(paths) == 1 and kwargs.get("name") else os.path.splitext(os.path.basename(p))[0], "png" if clear else "jpg") for p in paths]
        made, told, wrong, half = [], [], [], None
        for what, name, ending in jobs:
            to = None
            try:
                to, f = maker.place(name, ending)
                os.close(f)
                if first:
                    half, f = maker.place("First step", "jpg")
                    os.close(f)
                    subprocess.run([maker.program(), "--photo", half], input=json.dumps(dict(first, photo=paths[0])).encode("utf-8"), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
                    what = dict(what, photo=half)
                p = subprocess.run([maker.program(), "--photo", to], input=json.dumps(what).encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=120)
                r = json.loads(p.stdout.decode("utf-8"))
            except (OSError, ValueError, subprocess.TimeoutExpired):
                r = {"error": "could not be done."}
            if half:
                os.remove(half)
                half, what = None, dict(what, photo=paths[0])
            if r.get("error") or not os.path.getsize(to):
                if to and os.path.isfile(to):
                    os.remove(to)
                at = paths[r["at"]] if whole and isinstance(r.get("at"), int) else what.get("photo") or "The picture"
                why = r.get("error") or "could not be done."
                wrong.append(why if why.startswith("I can do that only") else "%s %s" % (os.path.basename(at), why))
                continue
            made.append(to)
            told.append({"name": os.path.basename(to), "size": "%d x %d" % (r["wide"], r["high"]), **({"photos in it": r["photos"]} if "photos" in r else {}),
                         **({"cut around": r["cut around"]} if r.get("cut around") else {}), **({"horizon": r["level"]} if r.get("level") else {})})
        if not made:
            return sorry(" ".join(wrong[:5]))
        self.pictures = [{"name": os.path.basename(p), "jpeg": j, "path": p} for p, j in ((p, reader.look(p)) for p in made[:6]) if j]
        names = [os.path.basename(p) for p in made]
        return json.dumps({"status": "success", "made": names if len(names) > 1 else names[0], "about": told[:20], **({"not done": wrong[:20]} if wrong else {}),
                           "note": "Under your answer; photos of theirs are as they were. Look at what you are shown before you say how it came out."}, ensure_ascii=False)
