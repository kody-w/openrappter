"""OpenRappter's own resource budget (rule 3763: a choked device gets OpenRappter uninstalled). Before any heavy step
(starting a mind, a download, a climb) the step asks here first. It backs off with one plain line when the computer is
short on free disk or memory, is busy, or when OpenRappter itself already uses its share. Standard library only.
OPENRAPPTER_FAKE_FREE_GB stands in for the free disk (proofs only); caps.json can only make the limits tighter."""
import json, os, shutil, subprocess, sys

def oh(*p): return os.path.join(os.path.expanduser("~"), ".openrappter", *p)

DEFAULTS = {"disk_budget_gb": 3.0, "keep_free_gb": 5.0, "keep_free_memory_gb": 1.0}

def limits():
    try: caps = json.load(open(oh("caps.json"), encoding="utf-8"))
    except (OSError, ValueError): caps = {}
    return {k: min(v, float(caps.get(k, v))) if k == "disk_budget_gb" else max(v, float(caps.get(k, v))) for k, v in DEFAULTS.items()}

def footprint_bytes():
    """Everything OpenRappter keeps: its folder (minds, records, controllers, kernels) and any helper it installed."""
    total = 0
    roots = [oh()]
    try: roots += [json.loads(l)["path"] for l in open(oh("installed.jsonl"), encoding="utf-8") if l.strip()]
    except (OSError, ValueError): pass
    for r in roots:
        for dp, dns, fns in os.walk(r, onerror=lambda e: None):
            for f in fns:
                try: total += os.lstat(os.path.join(dp, f)).st_size
                except OSError: pass
    return total

def free_gb():
    fake = os.environ.get("OPENRAPPTER_FAKE_FREE_GB")
    if fake: return float(fake)
    return shutil.disk_usage(os.path.expanduser("~")).free / 1e9

def free_memory_gb():
    try:
        if sys.platform == "darwin":
            out = subprocess.run(["/usr/bin/vm_stat"], capture_output=True, text=True, timeout=5).stdout
            page = 16384 if "16384" in out.splitlines()[0] else 4096
            pages = sum(int(l.split(":")[1].strip().rstrip(".")) for l in out.splitlines() if l.startswith(("Pages free", "Pages inactive", "Pages speculative")))
            return pages * page / 2**30
        if os.path.exists("/proc/meminfo"):
            return int(open("/proc/meminfo").read().split("MemAvailable:")[1].split()[0]) / 2**20
    except Exception: pass
    return 99.0   # cannot tell: do not block on memory

def size_words(n):
    if n >= 1e8: return "%.1f gigabytes" % (n / 1e9)
    if n >= 1e7: return "%d megabytes" % round(n / 1e6)
    return "%.1f megabytes" % max(0.1, n / 1e6)   # small sizes keep one decimal, so the number always reads plainly

def may_do_heavy(what="that"):
    """None when a heavy step may go ahead; else the one plain line that says why not."""
    lim = limits(); free = free_gb()
    if free < lim["keep_free_gb"]:
        return "I can't do %s now. Your disk has only %.0f gigabytes free. I always leave at least %.0f gigabytes for you." % (what, free, lim["keep_free_gb"])
    used = footprint_bytes() / 1e9
    if used >= lim["disk_budget_gb"]:
        return "I can't do %s now. I already use %s of your disk, and that is my limit. Ask me to tidy up first." % (what, size_words(used * 1e9))
    if free_memory_gb() < lim["keep_free_memory_gb"]:
        return "I can't do %s now. Your computer is low on memory, so I wait." % what
    return None

def footprint_line():
    lim = limits(); n = footprint_bytes()
    return "I use %s of your disk. My limit is %s." % (size_words(n), size_words(lim["disk_budget_gb"] * 1e9))
