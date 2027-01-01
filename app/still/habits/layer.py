"""OpenRappter habits (open source): the second clock. Habits run between turns with no model and notice things
(new files in a folder, an hour of the day, a long stretch without a break); what they noticed is handed to the next
model turn, which may add or change one habit within limits (REFLEX line, at most 12 habits, short words, no paths).
With no model they still run; only changing them waits for one.

Called by OpenRappter's layer slot (contract 1): python3 layer.py <moment>, one JSON in on stdin, one JSON out.
Also: python3 layer.py list | set (for the OpenRappter controller): {"home", "watch", "at", "say"} in.
"""
import json, os, re, sys, time
from pathlib import Path

WATCHES = ("new_files", "hour", "idle_minutes")
MAX_RULES = 12
START = [
    {"watch": "new_files", "at": "Downloads", "say": "{n} new files landed in Downloads.", "by": "start"},
    {"watch": "idle_minutes", "at": "50", "say": "You've been at it a while. Stretch?", "by": "start"},
]


def counted(say, n):
    """"{n} new files" reads "1 new file" when there is one."""
    text = say.replace("{n}", str(n))
    return re.sub(r"\b1 (new )?files\b", lambda m: "1 " + (m.group(1) or "") + "file", text) if n == 1 else text


def in_words(r):
    """A habit as the person reads it, with nothing of how it is written down."""
    if r["watch"] == "new_files": return f'I tell you when new files land in {r["at"]}'
    when = f'at {int(r["at"])}:00' if r["watch"] == "hour" else f'after {r["at"]} minutes without a break'
    return f'{when} I say "{r["say"]}"'


def store(home):
    d = Path(home) / "habits"; d.mkdir(parents=True, exist_ok=True); return d


def load(home):
    try: return json.loads((store(home) / "habits.json").read_text())
    except Exception: return [dict(r) for r in START]


def save(home, rules):
    p = store(home) / "habits.json"
    if p.exists(): (store(home) / "habits.before.json").write_text(p.read_text())
    p.write_text(json.dumps(rules, indent=1))


def hour_of(at):
    t = str(at).strip().lower().replace(" ", ""); pm, am = t.endswith("pm"), t.endswith("am")
    num = t[:-2] if (pm or am) else t
    try: h = int(num.split(":")[0])
    except ValueError: return None
    if (pm or am) and not 1 <= h <= 12: return None
    h = h + 12 if pm and h < 12 else (0 if am and h == 12 else h)
    return str(h) if 0 <= h < 24 else None


def plain_folder(at):
    """A plain relative folder under the person's home: no drive, share, ~, leading /, backslash or '..'."""
    a = str(at)
    return bool(a.strip()) and not a.startswith(("/", "~")) and "\\" not in a and ":" not in a \
        and ".." not in a.split("/")


def key(r): return f'{r["watch"]}|{r["at"]}'


def fire(rules, world, seen):
    """Pure: which habits fire, given the world and what each last saw (seen: {watch|at: value}; old list form = by position)."""
    if isinstance(seen, list): seen = {key(r): str(v) for r, v in zip(rules, seen)}
    elif not isinstance(seen, dict): seen = {}
    said, now = [], {}
    for r in rules:
        before = str(seen.get(key(r), ""))
        value, fires, n = before, False, 0
        if r["watch"] == "new_files" and r["at"] not in world["files"]: pass  # folder unread: keep what it last saw
        elif r["watch"] == "new_files":
            c = world["files"].get(r["at"], 0)
            was = int(before) if before.isdigit() else c
            value, fires, n = str(c), c > was, max(0, c - was)
        elif r["watch"] == "hour":
            value = str(world["hour"]); fires = r["at"] == value and before != value
        elif r["watch"] == "idle_minutes":
            over = str(world.get("idle_minutes", 0) >= int(r["at"]) if str(r["at"]).isdigit() else False).lower()
            value, fires = over, over == "true" and before != "true"
        if fires: said.append(counted(r["say"], n))
        now[key(r)] = value
    return said, now


def tick(i):
    home, user_home = i["home"], Path(i["user_home"])
    rules = load(home)
    files = {}
    for r in rules:
        if r["watch"] == "new_files":
            d = user_home / r["at"]
            try: files[r["at"]] = sum(1 for x in d.iterdir() if not x.name.startswith(".")) if d.is_dir() else 0
            except OSError: continue  # not readable yet (e.g. no access granted): skip quietly
    sp = store(home) / "seen.json"
    try: seen = json.loads(sp.read_text())
    except Exception: seen = []
    said, now = fire(rules, {"files": files, "hour": i.get("hour", 0), "idle_minutes": i.get("idle_minutes", 0)}, seen)
    sp.write_text(json.dumps(now))
    if said:
        with open(store(home) / "log.jsonl", "a") as f:
            for s in said: f.write(json.dumps({"at": int(time.time()), "said": s}) + "\n")
    return {"say": said}


def before_ask(i):
    home, words = i["home"], i["words"]
    p = store(home) / "log.jsonl"
    lines = []
    if p.exists():
        for l in p.read_text().splitlines():
            try: lines.append(json.loads(l)["said"])
            except Exception: pass
        with open(store(home) / "log.seen.jsonl", "a") as f: f.write(p.read_text())
        p.unlink()
    habits = "; ".join(f'{r["watch"]} {r["at"]} -> "{r["say"]}"' for r in load(home))
    noticed = f"While you were between turns, your habits noticed: {' '.join(lines)}. " if lines else ""
    ctx = (f"[{noticed}Your habits now: {habits}. To add or change one, put one line in your reply: "
           f'REFLEX {{"watch": one of {list(WATCHES)}, "at": "...", "say": "..."}}. Mention what they noticed only if it helps.]')
    return {"words": f"{ctx}\n\n{words}"}


def after_reply(i):
    home, reply = i["home"], i["reply"]
    changed, same, kept = None, "", []
    for line in reply.splitlines():
        t = line.strip()
        if changed is None and t.startswith("REFLEX "):
            try: r = json.loads(t[7:])
            except Exception: r = None
            ok = (isinstance(r, dict) and r.get("watch") in WATCHES and str(r.get("say", "")).strip() and len(r["say"]) <= 160
                  and len(str(r.get("at", ""))) <= 40 and ".." not in str(r.get("at", "")) and not str(r.get("at", "")).startswith("/"))
            if ok and r["watch"] == "new_files": ok = plain_folder(r["at"])
            if ok and r["watch"] == "hour":
                h = hour_of(r["at"]); ok = h is not None; r["at"] = h
            if ok:
                had = load(home)
                if any((x["watch"], x["at"], x["say"]) == (r["watch"], str(r["at"]), r["say"]) for x in had):
                    same = f"That habit is there already: {in_words(r)}."; continue  # Only said again: nothing new to tell.
                rules = [x for x in had if not (x["watch"] == r["watch"] and x["at"] == str(r["at"]))]
                if len(rules) >= MAX_RULES: changed = "That would be too many habits; none changed."
                else:
                    rules.append({"watch": r["watch"], "at": str(r["at"]), "say": r["say"], "by": "mind"}); save(home, rules)
                    changed = f"New habit: {in_words(r)}."
            else: changed = "A habit change was not allowed; none changed."
            continue
        kept.append(line)
    text = "\n".join(kept).strip()
    return {"reply": f"{text}\n\n{changed}" if changed else text or same}  # An answer is never left empty.

def list_(i):
    home = i["home"]; p = store(home) / "log.seen.jsonl"; q = store(home) / "log.jsonl"
    noticed = []
    for f in (p, q):
        if f.exists():
            for l in f.read_text().splitlines()[-10:]:
                try: noticed.append(json.loads(l)["said"])
                except Exception: pass
    return {"ok": True, "habits": load(home), "noticed_lately": noticed[-10:]}


def set_(i):
    line = "REFLEX " + json.dumps({"watch": i.get("watch", ""), "at": i.get("at", ""), "say": i.get("say", "")})
    out = after_reply({"home": i["home"], "reply": line})["reply"]
    out = out.strip()
    return {"ok": out.startswith(("New habit", "That habit is there")), "said": out, "habits": load(i["home"])}


if __name__ == "__main__":
    moment = sys.argv[1] if len(sys.argv) > 1 else ""
    fn = {"tick": tick, "before_ask": before_ask, "after_reply": after_reply, "list": list_, "set": set_}.get(moment)
    data = json.loads(sys.stdin.read() or "{}")
    print(json.dumps(fn(data) if fn else {}))
