"""Lungs: says how much room is left on this computer, what fills it, and offers to tidy.
It never deletes anything without the person's own yes for that one thing. Standard library only."""
import json, os, re, shutil, subprocess, sys, tempfile, time
try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None): self.name, self.metadata = name, metadata or {}

HERE = os.path.dirname(os.path.abspath(__file__))
OFFERS = os.path.join(HERE, "offers.json")
CHAIN = os.path.join(HERE, "chain.jsonl")   # tests point this at their own folder
DAY = 86400

def _home():
    """Where tidy looks. OPENRAPPTER_TIDY_ROOT points it at another home (a proof on a real disk from a test home)."""
    return os.environ.get("OPENRAPPTER_TIDY_ROOT") or os.path.expanduser("~")

def _real_home():
    """The signed-in person's real home, asked of the system (never of HOME)."""
    if os.name == "nt":
        try:
            import ctypes
            buf = ctypes.create_unicode_buffer(260)
            if ctypes.windll.shell32.SHGetFolderPathW(None, 0x0028, None, 0, buf) == 0: return buf.value
        except Exception: pass
        return None
    try:
        import pwd; return pwd.getpwuid(os.getuid()).pw_dir
    except Exception: return None

def home_bound():
    """True when tidy works in a home that is not the person's real one (a test home): then it is fail-closed and only
    ever looks at or touches paths inside that home. Machine-wide places (the Recycle Bin, shared temp folders) are out."""
    r = _real_home()
    return not r or os.path.normcase(os.path.realpath(r)) != os.path.normcase(os.path.realpath(_home()))

def inside_home(p):
    try: return os.path.commonpath([os.path.realpath(p), os.path.realpath(_home())]) == os.path.realpath(_home())
    except ValueError: return False

def offer_only():
    """OPENRAPPTER_OFFER_ONLY=1: tidy only offers. Nothing is moved or deleted, even with a yes (proofs on real disks)."""
    return os.environ.get("OPENRAPPTER_OFFER_ONLY") == "1"
def _gb(n): return round(n / 1e9, 1)
def _short(p): return p.replace(_home(), "~", 1) if p.startswith(_home()) else p

TIGHT_GB, TIGHT_PCT = 15.0, 10.0   # below either, tidy offers to free space on its own

def _usage():
    d = shutil.disk_usage(_home()); fake = os.environ.get("OPENRAPPTER_FAKE_FREE_GB")   # proofs only
    free = float(fake) * 1e9 if fake else d.free
    return free, d.total

def tight():
    free, total = _usage()
    return free / 1e9 < TIGHT_GB or (total and 100 * free / total < TIGHT_PCT)

def room():
    free, total = _usage(); pct = round(100 * free / total, 1) if total else 0
    line = "You have %s gigabytes free of %s gigabytes." % (_gb(free), _gb(total))
    offers = []
    if tight():
        line += " Your disk is almost full."
        t = tidy(limit_seconds=20); offers = t["offers"]
        if offers:   # the proactive offer: the big safe wins, by kind and size, nothing done without a yes per group
            groups = ", ".join("%s %s" % (o["short"], size_words(o["bytes"])) for o in offers[:4])
            line += " I can free about %s: %s. Say yes, and I clear the first one only." % (size_words(sum(o["bytes"] for o in offers)), groups)
    return {"ok": True, "free_gb": _gb(free), "total_gb": _gb(total), "free_pct": pct, "offers": offers, "line": line}

def size_of(path, stop):
    """Bytes in a folder, read only. Stops at the time limit and says the count is partial."""
    total, partial = 0, False
    for dp, dns, fns in os.walk(path, onerror=lambda e: None):
        dns[:] = [d for d in dns if not os.path.islink(os.path.join(dp, d))]
        for f in fns:
            try: total += os.lstat(os.path.join(dp, f)).st_size
            except OSError: pass
        if time.time() > stop: partial = True; break
    return total, partial

def _age_days(p):
    try: return int((time.time() - os.path.getmtime(p)) / DAY)
    except OSError: return None

def fit():
    """How this computer's owner fits tidy to their work (written by teach after a yes): folders to watch and file kinds."""
    try: return json.load(open(os.path.join(HERE, "fit.json"), encoding="utf-8"))
    except (OSError, ValueError): return {}

def kinds_in(folders, exts, stop):
    """Counts and sizes of files of some kinds, by name ending only. Never opens a file."""
    n = b = 0; exts = tuple(e.lower() for e in exts)
    for f in folders:
        for dp, dns, fns in os.walk(os.path.expanduser(f), onerror=lambda e: None):
            for x in fns:
                if x.lower().endswith(exts):
                    try: b += os.lstat(os.path.join(dp, x)).st_size; n += 1
                    except OSError: pass
            if time.time() > stop: return n, b
    return n, b

def size_words(n):
    """Sizes people read: gigabytes when big, megabytes when small, never 0.0."""
    if n >= 1e8: return "%s gigabytes" % _gb(n)
    if n >= 1e6: return "1 megabyte" if round(n / 1e6) == 1 else "%d megabytes" % round(n / 1e6)
    return "less than 1 megabyte"

def what_fills(limit_seconds=60, top=8):
    """The biggest folders in the home folder, read only. Nothing is cleared."""
    r = _what_fills(limit_seconds, top); f = fit()
    if f.get("watch") and f.get("kinds"):
        n, b = kinds_in(f["watch"], f["kinds"], time.time() + max(5, limit_seconds / 2))
        r["watched"] = {"label": f.get("label", "watched"), "folders": f["watch"], "files": n, "gb": _gb(b)}
        r["line"] += " Your %s files take %s gigabytes in the folders I watch." % (f.get("label", "watched"), _gb(b))
    return r

def _what_fills(limit_seconds=60, top=8):
    h = _home(); kids = []
    for root in (h, os.path.join(h, "Library")):
        try: kids += [os.path.join(root, c) for c in os.listdir(root) if os.path.isdir(os.path.join(root, c)) and c != ".openrappter"
                      and not os.path.islink(os.path.join(root, c)) and os.path.join(root, c) != os.path.join(h, "Library")]
        except OSError: pass
    end = time.time() + limit_seconds; each = max(1.0, limit_seconds / max(1, len(kids))); rows = []
    for k in kids:
        if time.time() > end: break
        n, part = size_of(k, min(end, time.time() + each))
        rows.append({"folder": _short(k), "gb": _gb(n), "bytes": n, "partial": part, "days_since_changed": _age_days(k)})
    rows.sort(key=lambda r: -r["bytes"]); rows = rows[:top]
    if rows and rows[0]["bytes"] > 0:
        names = ", ".join("%s (%s)" % (os.path.basename(r["folder"]), size_words(r["bytes"])) for r in rows[:3])
        line = "These folders take the most room: %s. You have %s gigabytes free. I looked only. I cleared nothing." % (names, _gb(shutil.disk_usage(_home()).free))
    else:
        line = "I found no big folders. You have %s gigabytes free. I cleared nothing." % _gb(shutil.disk_usage(_home()).free)
    return {"ok": True, "biggest": rows, "line": line}

INSTALLERS = (".dmg", ".pkg", ".msi", ".exe", ".iso", ".msix", ".appinstaller")
SHORT = {"trash": "Trash", "caches": "app caches", "old-temp": "old temp files", "old-installers": "old installers",
         "recycle": "Recycle Bin", "browser-caches": "browser caches", "ai-leftovers": "coding tool leftovers"}

def _candidates():
    """The only kinds it ever offers, all safe by kind: the Trash, app caches, old temp files, and installers in
    Downloads nobody opened in 30 days. Never documents, photos, or anything it cannot place in one of these."""
    h = _home(); out = []
    if os.name == "nt":
        if _is_real_profile(h):   # the Recycle Bin belongs to the signed-in person, never to a test home or another root
            out += [("recycle", p, "the Recycle Bin", 0) for p in _recycle_bins()]
        for name, rel in (("browser-caches", ("AppData", "Local", "Google", "Chrome", "User Data", "Default", "Cache")),
                          ("browser-caches", ("AppData", "Local", "Microsoft", "Edge", "User Data", "Default", "Cache"))):
            p = os.path.join(h, *rel)
            if os.path.isdir(p): out.append((name, p, "browser caches (the browser makes them again)", 0))
        temp = os.path.join(h, "AppData", "Local", "Temp")
    else:
        if os.path.isdir(os.path.join(h, ".Trash")): out.append(("trash", os.path.join(h, ".Trash"), "the Trash", 0))
        caches = os.path.join(h, "Library", "Caches") if sys.platform == "darwin" else os.path.join(h, ".cache")
        if os.path.isdir(caches): out.append(("caches", caches, "the app caches (apps make these again when they need them)", 0))
        temp = tempfile.gettempdir() if not os.environ.get("OPENRAPPTER_TIDY_ROOT") else os.environ.get("OPENRAPPTER_TIDY_TEMP", tempfile.gettempdir())
    if os.path.isdir(temp): out.append(("old-temp", temp, "files in the temp folder that nobody changed in 7 days", 7))
    dl = os.path.join(h, "Downloads")
    if os.path.isdir(dl): out.append(("old-installers", dl, "installers in Downloads that nobody opened in 30 days", 30))
    if home_bound(): out = [c for c in out if inside_home(c[1])]   # fail-closed: nothing outside a test home
    return out

def _is_real_profile(h):
    """True only when tidy looks at the signed-in person's own profile folder (asked of Windows, not of HOME)."""
    try:
        import ctypes
        from ctypes import wintypes
        buf = ctypes.create_unicode_buffer(260)
        if ctypes.windll.shell32.SHGetFolderPathW(None, 0x0028, None, 0, buf) != 0: return False   # the profile folder
        return os.path.normcase(os.path.abspath(buf.value)) == os.path.normcase(os.path.abspath(h))
    except Exception:
        return False

def _recycle_bins():
    """This person's own Recycle Bin folders (one per drive), only the ones they can read."""
    out = []
    for drive in ("C:\\",):
        root = os.path.join(drive, "$Recycle.Bin")
        try:
            for sid in os.listdir(root):
                p = os.path.join(root, sid)
                try: os.listdir(p); out.append(p)
                except OSError: pass
        except OSError: pass
    return out

def _home_bin():
    return os.path.join(_home(), ".Trash") if os.name != "nt" else os.path.join(_home(), "Recycle Bin (this home)")

def to_trash(p):
    """Moves one item to the Trash so it can be put back. True when it went there. In a test home on Windows it goes to
    that home's own bin folder: the real Recycle Bin is machine-wide and never touched from a test home."""
    h = _home()
    if os.name == "nt" and home_bound():
        b = _home_bin(); os.makedirs(b, exist_ok=True); dst = os.path.join(b, os.path.basename(p))
        if os.path.exists(dst): dst += " %d" % int(time.time())
        try: shutil.move(p, dst); return True
        except OSError: return False
    if sys.platform == "darwin":
        t = os.path.join(h, ".Trash"); os.makedirs(t, exist_ok=True)
        dst = os.path.join(t, os.path.basename(p))
        if os.path.exists(dst): dst += " %d" % int(time.time())
        try: shutil.move(p, dst); return True
        except OSError: return False
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes
            class OP(ctypes.Structure):
                _fields_ = [("hwnd", wintypes.HWND), ("wFunc", wintypes.UINT), ("pFrom", wintypes.LPCWSTR), ("pTo", wintypes.LPCWSTR),
                            ("fFlags", ctypes.c_uint16), ("fAnyOperationsAborted", wintypes.BOOL), ("hNameMappings", ctypes.c_void_p), ("lpszProgressTitle", wintypes.LPCWSTR)]
            op = OP(None, 3, os.path.abspath(p) + "\0", None, 0x0040 | 0x0010 | 0x0004 | 0x0400, False, None, None)   # delete, allow undo, silent, no confirm
            return ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op)) == 0 and not os.path.exists(p)
        except Exception: return False
    # Linux: the shared freedesktop Trash, so the file manager can put it back
    t = os.path.join(h, ".local", "share", "Trash"); os.makedirs(os.path.join(t, "files"), exist_ok=True); os.makedirs(os.path.join(t, "info"), exist_ok=True)
    name = os.path.basename(p); dst = os.path.join(t, "files", name)
    if os.path.exists(dst): name += ".%d" % int(time.time()); dst = os.path.join(t, "files", name)
    try:
        open(os.path.join(t, "info", name + ".trashinfo"), "w").write("[Trash Info]\nPath=%s\nDeletionDate=%s\n" % (os.path.abspath(p), time.strftime("%Y-%m-%dT%H:%M:%S")))
        shutil.move(p, dst); return True
    except OSError: return False

def _old_items(path, days):
    cut = time.time() - days * DAY; items = []
    try: names = os.listdir(path)
    except OSError: return items
    for n in names:
        p = os.path.join(path, n)
        try:
            st = os.lstat(p)
            if st.st_mtime < cut and (not hasattr(os, "getuid") or st.st_uid == os.getuid()): items.append(p)
        except OSError: pass
    return items

def _items(kind, path, days):
    if kind == "ai-leftovers":
        lo = ai_leftovers() or {}
        return [it["path"] for it in lo.get("items", []) if not home_bound() or inside_home(it["path"])]
    if kind == "old-temp": return _old_items(path, days)
    if kind == "old-installers":
        cut = time.time() - days * DAY
        return [p for p in (os.path.join(path, n) for n in os.listdir(path)) if p.lower().endswith(INSTALLERS) and os.path.isfile(p)
                and max(os.path.getmtime(p), os.path.getatime(p)) < cut]
    try: return [os.path.join(path, n) for n in os.listdir(path)]
    except OSError: return []

def _rust_offers(limit_seconds):
    """The Rust app measures the safe kinds (rust-anything: it answers only when sure). None: measure here instead."""
    if os.environ.get("OPENRAPPTER_TIDY_PYTHON") == "1": return None
    exe = os.environ.get("OPENRAPPTER_BIN") or shutil.which("openrappter")
    if not exe or not os.path.isfile(exe): return None
    temp = next((p for k, p, w, d in _candidates() if k == "old-temp"), os.path.join(_home(), ".no-temp-folder"))   # none: Rust skips it too
    try:
        out = subprocess.run([exe, "--tidy-offers", _home(), temp, str(int(limit_seconds))], capture_output=True, text=True, timeout=limit_seconds + 30)
        r = json.loads(out.stdout.strip().splitlines()[-1])
    except Exception: return None
    if r.get("handback"): return None
    return [dict(o, short=SHORT.get(o["what"], o["what"]), gb=_gb(o["bytes"]), partial=False) for o in r.get("offers", [])]

def _leftover_temps():
    h = _home()
    if os.name == "nt": return [os.path.join(h, "AppData", "Local", "Temp")]
    if os.environ.get("OPENRAPPTER_TIDY_TEMP"): ts = [os.environ["OPENRAPPTER_TIDY_TEMP"]]   # a proof names its one folder
    else: ts = [tempfile.gettempdir()] + [x for x in ("/private/tmp", "/tmp") if os.path.isdir(x)]
    return [t for t in ts if not home_bound() or inside_home(t)]

def ai_leftovers():
    """Coding-tool leftovers, checked one by one in the Rust app (in use, recently changed, kept, unsaved git work)."""
    exe = os.environ.get("OPENRAPPTER_BIN") or shutil.which("openrappter")
    if not exe or not os.path.isfile(exe): return None
    try:
        out = subprocess.run([exe, "--ai-leftovers", _home()] + _leftover_temps(), capture_output=True, text=True, timeout=300)
        return json.loads(out.stdout.strip().splitlines()[-1])
    except Exception: return None

def keep(path):
    """Never offer this folder again (the person's choice, kept in their home)."""
    f = os.path.join(_home(), ".openrappter", "tidy-keep.json")
    try: ks = json.load(open(f, encoding="utf-8"))
    except (OSError, ValueError): ks = []
    p = os.path.abspath(os.path.expanduser(path))
    if p not in ks: ks.append(p)
    os.makedirs(os.path.dirname(f), exist_ok=True); json.dump(ks, open(f, "w", encoding="utf-8"), indent=1)
    return {"ok": True, "line": "I keep that folder, and I never offer it again."}

def tidy(limit_seconds=30, only=None):
    """Offer, never do: lists what could be cleared and how much room each would free. `only` names one group."""
    fast = _rust_offers(limit_seconds)
    offers = fast if fast is not None else _python_offers(limit_seconds)
    lo = ai_leftovers()
    if lo and lo.get("items") and lo.get("bytes", 0) >= 1_000_000:
        offers.append({"what": "ai-leftovers", "words": "coding tool leftovers (copies and scratch folders)", "short": SHORT["ai-leftovers"],
                       "gb": _gb(lo["bytes"]), "bytes": lo["bytes"], "folder": "", "items": lo["items"], "fills_most": lo.get("fills_most")})
        offers.sort(key=lambda o: -o["bytes"])
    return _offer_reply(offers, only)

def _python_offers(limit_seconds=30):
    offers = []; cands = _candidates()
    for i, (kind, path, words, days) in enumerate(cands):
        end = time.time() + limit_seconds / len(cands)   # each kind gets its share: one big folder never hides the rest
        items = _items(kind, path, days); n = 0
        for p in items:
            if time.time() > end: break
            if os.path.isdir(p) and not os.path.islink(p): n += size_of(p, end)[0]
            else:
                try: n += os.lstat(p).st_size
                except OSError: pass
        prev = next((o for o in offers if o["what"] == kind), None)
        if prev: prev["bytes"] += n; prev["gb"] = _gb(prev["bytes"]); prev.setdefault("folders", [prev["folder"]]).append(path); continue
        if n >= 1_000_000: offers.append({"what": kind, "words": words, "short": SHORT[kind], "gb": _gb(n), "bytes": n, "folder": path, "partial": time.time() > end})
    offers.sort(key=lambda o: -o["bytes"])
    return offers

def _offer_reply(offers, only=None):
    json.dump({"at": time.time(), "offers": offers}, open(OFFERS, "w", encoding="utf-8"), indent=1)
    if not offers:
        return {"ok": True, "offers": [], "line": "I found nothing safe to clear right now."}
    total = _gb(sum(o["bytes"] for o in offers))
    first = offers[0]
    # One line per group, biggest first: what it is and about how big. "At least" when the count ran out of time.
    rows = []
    for o in offers:
        rows.append("%s: %s%s." % (o["words"][0].upper() + o["words"][1:], "at least " if o.get("partial") else "about ", size_words(o["bytes"])))
        for it in (o.get("items") or [])[:3]: rows.append("  %s (%s) %s" % (os.path.basename(it["path"]), size_words(it["bytes"]), it["why"]))
        if o.get("fills_most"): rows.append("  %s leaves the most of these. Its settings can stop it at the source." % o["fills_most"])
    pick = next((o for o in offers if o["what"] == only), None) if only else None
    if only and not pick:
        return {"ok": True, "offers": offers, "line": "I found nothing to clear there right now."}
    if pick:
        how = ("move them to %s, so you can put them back" % (("this home's Trash folder" if home_bound() else "the Recycle Bin (the Windows Trash)") if os.name == "nt" else "the Trash")) if pick["what"] in ("caches", "old-installers", "browser-caches", "ai-leftovers") else ("empty it for good" if pick["what"] in ("trash", "recycle") else "clear them for good")
        rows = ["  %s (%s) %s" % (os.path.basename(it["path"]), size_words(it["bytes"]), it["why"]) for it in (pick.get("items") or [])[:5]]
        if pick.get("fills_most"): rows.append("  %s leaves the most of these. Its settings can stop it at the source." % pick["fills_most"])
        return {"ok": True, "offers": offers, "line": "%s: about %s.\n" % (pick["words"][0].upper() + pick["words"][1:], size_words(pick["bytes"])) +
                ("\n".join(rows) + "\n" if rows else "") + "Say yes, and I %s." % how}
    line = ("I can free about %s.\n" % size_words(sum(o["bytes"] for o in offers)) + "\n".join(rows) +
            "\nSay yes, and I clear the first one only.")
    return {"ok": True, "offers": offers, "line": line}

def _open_under(path):
    """Paths under a folder that some app has open now (one lsof call). None when this computer cannot tell."""
    lsof = shutil.which("lsof") or ("/usr/sbin/lsof" if os.path.exists("/usr/sbin/lsof") else None)
    if not lsof or not os.path.isdir(path): return None
    try: out = subprocess.run([lsof, "-Fn", "+D", path], capture_output=True, text=True, timeout=120).stdout
    except subprocess.TimeoutExpired: return None
    return {l[1:] for l in out.splitlines() if l.startswith("n")}

def _in_use(path):
    lsof = shutil.which("lsof")
    if not lsof or not os.path.isdir(path): return False
    try: out = subprocess.run([lsof, "+D", path], capture_output=True, text=True, timeout=60).stdout.strip().splitlines()
    except subprocess.TimeoutExpired: return True
    return len(out) > 1

def clear(what, yes=""):
    """Clears ONE offered thing, only with the person's yes. Old offers (over a day) must be looked at again."""
    if offer_only():
        return {"ok": False, "state": "offer_only", "line": "I only show what I could free here. I changed nothing."}
    if str(yes).strip().lower() != "yes":
        return {"ok": False, "state": "needs_yes", "line": "Clearing is for good. I need your yes for this one thing first."}
    try: o = json.load(open(OFFERS, encoding="utf-8"))
    except (OSError, ValueError): o = {}
    offer = next((x for x in o.get("offers", []) if x["what"] == what), None)
    if not offer or time.time() - o.get("at", 0) > DAY:
        return {"ok": False, "state": "not_offered", "line": "I did not offer that. Ask me to tidy first, then say yes to one thing."}
    kind = offer["what"]; path = "-" if kind == "ai-leftovers" else next((p for k, p, w, d in _candidates() if k == kind), None)
    if not path: return {"ok": False, "state": "not_offered", "line": "That place is not here now. I cleared nothing."}
    busy = _open_under(path) if kind != "ai-leftovers" else set()   # items an app has open right now stay; the rest can go
    if busy is None and kind not in ("old-temp", "caches", "old-installers", "browser-caches") and _in_use(path):
        return {"ok": False, "state": "in_use", "line": "An app is using that place now. I left it alone."}
    before = shutil.disk_usage(_home()).free; gone = 0
    days = 0 if kind == "ai-leftovers" else next(d for k, p, w, d in _candidates() if k == kind)
    moved = 0; skipped = 0; failed = 0
    if kind == "recycle" and os.name == "nt" and (home_bound() or not _is_real_profile(_home())):
        return {"ok": False, "state": "not_offered", "line": "The Recycle Bin is not part of this folder. I changed nothing."}
    if kind == "recycle" and os.name == "nt":   # the shell empties it the right way (its own items and their records)
        try:
            import ctypes
            ok = ctypes.windll.shell32.SHEmptyRecycleBinW(None, None, 0x1 | 0x2 | 0x4) in (0, -2147418113)   # no confirm, no progress, no sound
        except Exception: ok = False
        after = shutil.disk_usage(_home()).free
        if not ok: return {"ok": False, "state": "failed", "line": "I could not empty the Recycle Bin. Nothing changed."}
        with open(CHAIN, "a", encoding="utf-8") as f: f.write(json.dumps({"kind": "cleared", "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "what": kind}) + "\n")
        return {"ok": True, "cleared": kind, "free_gb": _gb(after), "line": "I emptied the Recycle Bin. You now have %s gigabytes free." % _gb(after)}
    for p in _items(kind, path, days):
        if home_bound() and not inside_home(p): skipped += 1; continue   # fail-closed: never outside a test home
        if busy and any(b == p or b.startswith(p + os.sep) for b in busy): skipped += 1; continue
        try:
            if kind in ("old-installers", "caches", "browser-caches", "ai-leftovers"):
                if to_trash(p): moved += 1; gone += 1
                else: failed += 1   # never deleted for good when it was offered as "you can put them back"
                continue
            if os.path.isdir(p) and not os.path.islink(p): shutil.rmtree(p)
            else: os.remove(p)
            gone += 1
        except OSError: failed += 1
    after = shutil.disk_usage(_home()).free
    with open(CHAIN, "a", encoding="utf-8") as f:
        f.write(json.dumps({"kind": "cleared", "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "what": kind, "items": gone}) + "\n")
    bin_ = ("this home's Trash folder" if home_bound() else "the Recycle Bin (the Windows Trash)") if os.name == "nt" else "the Trash"
    if gone == 0 and failed:
        return {"ok": False, "state": "failed", "left": failed, "line": "I could not clear %s. Nothing changed." % offer["words"].split(" (")[0]}
    note = (" %d items were in use or locked, so I left them." % (failed + skipped)) if failed + skipped else ""
    return {"ok": True, "cleared": kind, "items": gone, "free_gb": _gb(after), "left": failed + skipped,
            "moved_to_trash": moved, "left_in_use": skipped,
            "line": (("I moved %s to %s, so you can put them back. You now have %s gigabytes free." % (offer["words"].split(" (")[0], bin_, _gb(after))) if moved
                    else "I cleared %s. You now have %s gigabytes free." % (offer["words"].split(" (")[0], _gb(after))) + note}

REPORT = lambda: os.path.join(os.path.expanduser("~"), ".openrappter", "tidy-report.json")

def report(show=15):
    """The groundwork, done once (rule 3808): every candidate with size, reason and checks. Offer-only; nothing goes."""
    exe = os.environ.get("OPENRAPPTER_BIN") or shutil.which("openrappter")
    if not exe or not os.path.isfile(exe): return {"ok": False, "line": "I can't look right now. Ask me again in a minute."}
    temp = next((p for k, p, w, d in _candidates() if k == "old-temp"), os.path.join(_home(), ".no-temp-folder"))
    try:
        out = subprocess.run([exe, "--tidy-report", _home(), temp, "1" if home_bound() else "0"] + _leftover_temps(), capture_output=True, text=True, timeout=600)
        r = json.loads(out.stdout.strip().splitlines()[-1])
    except Exception:
        return {"ok": False, "line": "I could not finish looking. I changed nothing."}
    r["at"] = time.time(); os.makedirs(os.path.dirname(REPORT()), exist_ok=True)
    json.dump(r, open(REPORT(), "w", encoding="utf-8"), indent=1)
    with open(CHAIN, "a", encoding="utf-8") as f: f.write(json.dumps({"kind": "scanned", "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "items": len(r["items"])}) + "\n")
    items = r["items"]
    if not items: return {"ok": True, "report": r, "line": "I looked at everything once. I found nothing to clear."}
    rows = ["%d. %s (%s). %s%s" % (i["n"], os.path.basename(i["path"].rstrip("/\\")), size_words(i["bytes"]), i["reason"],
            "" if i["safe"] else " Leave this alone: an app has it open.") for i in items[:show]]
    more = len(items) - show
    line = ("I looked at everything once. I found %d things, and %s of them are safe to clear.\n" % (len(items), size_words(r["safe_bytes"])) +
            "\n".join(rows) + ("\nAnd %d smaller things." % more if more > 0 else "") +
            "\nNothing is gone yet. Say clear and the numbers, like clear 1, 3. Say keep and a number, and I never offer it again.")
    return {"ok": True, "report": r, "line": line}

MAP = lambda: os.path.join(os.path.expanduser("~"), ".openrappter", "tidy-map.json")

RAW_ID = re.compile(r"^[a-z][a-z0-9-]*(?:\.[A-Za-z][A-Za-z0-9-]*){2,}$")

def plain_place(name):
    """A folder name people can read: a raw app ID (com.apple.x) becomes what it is, in plain words."""
    if RAW_ID.match(name): return "an app's private storage, owned by the system"
    if re.fullmatch(r"[0-9A-Fa-f-]{16,}", name): return "a folder the system keeps for itself"
    return name

def drive_map():
    """The whole drive, accounted for (rule 3809): each place with its size and a plain label. Names and sizes only."""
    exe = os.environ.get("OPENRAPPTER_BIN") or shutil.which("openrappter")
    if not exe or not os.path.isfile(exe): return {"ok": False, "line": "I can't look right now. Ask me again in a minute."}
    try:
        out = subprocess.run([exe, "--tidy-map", os.environ.get("OPENRAPPTER_TIDY_ROOT") or _real_home() or _home(), "420"], capture_output=True, text=True, timeout=600)
        m = json.loads(out.stdout.strip().splitlines()[-1])
    except Exception:
        return {"ok": False, "line": "I could not finish the map. I changed nothing."}
    m["at"] = time.time(); os.makedirs(os.path.dirname(MAP()), exist_ok=True); json.dump(m, open(MAP(), "w", encoding="utf-8"), indent=1)
    # Leaves: a big "not sure" place counts through its labeled children; the rest of it stays "not sure".
    def leaves_of(p):
        kids = p.get("children") or []
        if not kids: return [p]
        out, moved = [], 0
        for k in kids:
            if k["label"] != "not sure, you decide": out.append(k); moved += k["bytes"]
            elif k.get("children"):   # one level deeper: its labeled parts move out, the rest stays with it
                sub = [x for x in leaves_of(k) if x is not k and x.get("path") != k["path"]]
                for x in sub:
                    if x["label"] != "not sure, you decide": out.append(x); moved += x["bytes"]
        rest = p["bytes"] - moved
        if rest > 0: out.append(dict(p, bytes=rest))
        return out
    leaves = [x for p in m["places"] for x in leaves_of(p)]
    by = {}
    for p in leaves: by.setdefault(p["label"], []).append(p)
    def name(p): return (p["reason"][:1].upper() + p["reason"][1:]) if p.get("unreadable") else plain_place(os.path.basename(p["path"].rstrip("/\\")) or p["path"])
    def part(label):
        ps = sorted(by.get(label, []), key=lambda p: -p["bytes"]); tot = sum(p["bytes"] for p in ps)
        top = ", ".join("%s %s" % (name(p), size_words(p["bytes"])) for p in ps[:3])
        return "%s: %s (%s)." % (label[0].upper() + label[1:], size_words(tot), top) if ps else None
    lines = ["Your disk holds %s. I can account for %d%% of it." % (size_words(m["used_bytes"]), round(100 * m["covered"]))]
    lines += [x for x in (part("can go"), part("should stay"), part("not sure, you decide")) if x]
    if m.get("unreadable_bytes", 0) > 1e9:
        parts = m.get("system_parts") or []
        names = []
        for x in (m.get("refused_places") or []):
            n = plain_place(os.path.basename(x.rstrip("/\\")) or x)
            if n not in names: names.append(n)
        names = names[:3]
        lines.append("%s of it is system space I can't look into without your password%s." % (size_words(m["unreadable_bytes"]),
                     (", such as " + ", ".join(names)) if names and not parts else ""))
        if parts:   # what the system itself reports: name each part and its size
            lines.append("Windows says this holds %s." % " and ".join("%s (%s)" % (p["name"], size_words(p["bytes"])) for p in parts))
    lines.append("Nothing is gone. Ask me what you can clear, and I list each thing.")
    return {"ok": True, "map": m, "line": "\n".join(lines)}

def _chosen(nums):
    try: r = json.load(open(REPORT(), encoding="utf-8"))
    except (OSError, ValueError): return None, []
    if time.time() - r.get("at", 0) > DAY: return None, []
    want = set(int(n) for n in nums)
    return r, [i for i in r["items"] if i["n"] in want]

def choose(nums):
    """The person's pick from the report: say exactly what goes and how, then wait for the yes."""
    r, picked = _chosen(nums)
    if r is None: return {"ok": False, "state": "no_report", "line": "Ask me what you can clear first. Then pick by number."}
    if not picked: return {"ok": False, "state": "none", "line": "Those numbers are not in the list."}
    unsafe = [i for i in picked if not i["safe"]]
    if unsafe: return {"ok": False, "state": "unsafe", "line": "Number %d is in use right now, so I leave it alone." % unsafe[0]["n"]}
    words = ", ".join("%d (%s)" % (i["n"], size_words(i["bytes"])) for i in picked)
    back = all(i["put_back"] for i in picked)
    return {"ok": True, "state": "chosen", "nums": [i["n"] for i in picked],
            "line": "I will clear %s. %s Say yes." % (words, "You can put them back from the Trash." if back else "Some go for good.")}

def clear_items(nums, yes=""):
    """Clears exactly the chosen report items and nothing else, with the person's yes. Put-back-able ones go to the Trash."""
    if offer_only(): return {"ok": False, "state": "offer_only", "line": "I only show what I could free here. I changed nothing."}
    if str(yes).strip().lower() != "yes": return {"ok": False, "state": "needs_yes", "line": "I need your yes first."}
    r, picked = _chosen(nums)
    if not picked: return {"ok": False, "state": "none", "line": "Ask me what you can clear first."}
    gone = failed = 0
    for i in picked:
        p = i["path"]
        if not os.path.exists(p) or (home_bound() and not inside_home(p)) or not i["safe"]: failed += 1; continue
        try:
            if i["put_back"] and to_trash(p): gone += 1; continue
            if i["put_back"]: failed += 1; continue
            shutil.rmtree(p) if os.path.isdir(p) and not os.path.islink(p) else os.remove(p); gone += 1
        except OSError: failed += 1
    with open(CHAIN, "a", encoding="utf-8") as f: f.write(json.dumps({"kind": "cleared", "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "items": [i["n"] for i in picked], "gone": gone}) + "\n")
    if not gone: return {"ok": False, "state": "failed", "line": "I could not clear those. Nothing changed."}
    return {"ok": True, "gone": gone, "line": "I cleared %d of the %d you picked. You now have %s gigabytes free.%s" %
            (gone, len(picked), _gb(shutil.disk_usage(_home()).free), (" %d could not go, so they stay." % failed) if failed else "")}

def keep_item(n):
    r, picked = _chosen([n])
    if not picked: return {"ok": False, "line": "That number is not in the list."}
    return keep(picked[0]["path"])

class LungsAgent(BasicAgent):
    def __init__(self):
        self.name = "lungs"
        self.metadata = {"name": self.name,
            "description": "Free space on this computer: room says how much is left, what_fills names the biggest folders, "
                           "tidy offers things that are safe to clear, clear removes one offered thing only after the person says yes.",
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ["room", "what_fills", "tidy", "clear"]},
                "what": {"type": "string", "description": "clear: which offered thing (trash, caches or old-temp)."},
                "yes": {"type": "string", "description": "clear: the person's own 'yes'. Never fill this in for them."}},
                "required": []}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, action="room", what="", yes="", **kw):
        if action == "room": return room()
        if action == "what_fills": return what_fills(int(kw.get("limit_seconds") or 60))
        if action == "tidy": return tidy(int(kw.get("limit_seconds") or 30), kw.get("only"))
        if action == "keep": return keep(kw.get("path") or kw.get("text") or "")
        if action == "report": return report()
        if action == "map": return drive_map()
        if action == "choose": return choose(kw.get("nums") or [])
        if action == "clear_items": return clear_items(kw.get("nums") or [], yes)
        if action == "keep_item": return keep_item(kw.get("n"))
        if action == "clear": return clear(what, yes)
        return {"ok": False, "line": "Ask me for room, what fills the disk, or tidy."}
