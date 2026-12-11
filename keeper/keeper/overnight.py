"""Layer 4: better overnight. Wait for an idle machine, run queued trials gently, leave one morning card."""
from __future__ import annotations

import ctypes
import json
import os
import re
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path

from .carry import Change, carry, guard_home
from .trial import Trial


# ---- what the machine is doing -------------------------------------------------------------

def cpu_busy() -> float:
    """Fraction of the machine in use, 0..1."""
    if sys.platform == "win32":
        k = ctypes.windll.kernel32
        FT = ctypes.c_ulonglong

        def snap():
            i, kk, u = FT(), FT(), FT()
            k.GetSystemTimes(ctypes.byref(i), ctypes.byref(kk), ctypes.byref(u))
            return i.value, kk.value + u.value
        i1, t1 = snap(); time.sleep(1); i2, t2 = snap()
        return 0.0 if t2 == t1 else 1 - (i2 - i1) / (t2 - t1)
    if sys.platform == "darwin":   # load average lies on a Mac with many waiting threads; ask top
        out = subprocess.run(["top", "-l", "2", "-n", "0", "-s", "1"], capture_output=True, text=True).stdout
        idle = re.findall(r"([\d.]+)% idle", out)
        if idle:
            return 1 - float(idle[-1]) / 100
    return min(1.0, os.getloadavg()[0] / (os.cpu_count() or 1))


def keyboard_idle_seconds() -> float:
    if sys.platform == "darwin":
        out = subprocess.run(["ioreg", "-c", "IOHIDSystem"], capture_output=True, text=True).stdout
        m = re.search(r'"HIDIdleTime" = (\d+)', out)
        return int(m.group(1)) / 1e9 if m else 0.0
    if sys.platform == "win32":
        class LII(ctypes.Structure):
            _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]
        li = LII(); li.cbSize = ctypes.sizeof(LII)
        if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(li)):
            return 0.0
        return (ctypes.windll.kernel32.GetTickCount() - li.dwTime) / 1000
    return 0.0   # unknown: never assume idle


def be_gentle() -> str:
    """Lowest polite priority (like nice), never background mode."""
    if sys.platform == "win32":
        BELOW_NORMAL = 0x4000
        ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), BELOW_NORMAL)
        return "below-normal"
    return f"nice {os.nice(10)}"


@dataclass
class IdleGate:
    max_cpu: float = 0.30       # busy fraction
    idle_minutes: float = 10
    cpu=staticmethod(cpu_busy)
    keys=staticmethod(keyboard_idle_seconds)

    def check(self) -> tuple[bool, str]:
        c, k = self.cpu(), self.keys()
        ok = c <= self.max_cpu and k >= self.idle_minutes * 60
        return ok, f"cpu {c:.0%} (need <= {self.max_cpu:.0%}), keys idle {k/60:.1f} min (need >= {self.idle_minutes})"

    def wait(self, poll: float = 60, give_up: float = 8 * 3600, sleep=time.sleep) -> tuple[bool, list[str]]:
        seen, waited = [], 0.0
        while True:
            ok, why = self.check()
            seen.append(why)
            if ok:
                return True, seen
            if waited >= give_up:
                return False, seen
            sleep(poll); waited += poll


# ---- the morning card ----------------------------------------------------------------------

def morning_card(home: Path, name: str, wins: int, total: int, kept: list[str], now: float | None = None,
                 change: list[dict] | None = None) -> Path:
    """One card in the core's Need shape (app/Sources/OpenRappterCore/Needs.swift)."""
    now = now or time.time()
    nid = "keeper-morning-" + time.strftime("%Y-%m-%d", time.localtime(now))
    card = {
        "id": nid,
        "title": f"Your {name} got better at {wins} of {total} of your real questions.",
        "ctx": ("Tried overnight on " + ", ".join(kept) + ".") if kept else "Nothing won overnight; nothing changed.",
        "opts": [{"label": "Keep", "rec": True, "action": "keeper-keep"},
                 {"label": "Undo", "action": "keeper-undo"}],
        "source": "keeper",
        "created": now,
        "change": change or [],  # the exact writes; Undo reverses every one
    }
    if change:
        card["ctx"] += f" Changed {len(change)} file{'s' if len(change) != 1 else ''}: " + ", ".join(c["path"] for c in change[:3]) + "."
    d = home / ".openrappter" / "needs"
    d.mkdir(parents=True, exist_ok=True)
    out = d / f"{nid}.json"
    tmp = d / f".{nid}.json.tmp"
    tmp.write_text(json.dumps(card))
    os.replace(tmp, out)
    return out


def run_overnight(home: str, queue: list[Change], trial: Trial, name: str = "AIs",
                  gate: IdleGate | None = None, poll: float = 60, give_up: float = 8 * 3600) -> dict:
    h = guard_home(home)
    gate = gate or IdleGate()
    idle, seen = gate.wait(poll=poll, give_up=give_up)
    report = {"idle": idle, "gate": seen, "runs": []}
    if not idle:
        return report
    report["priority"] = be_gentle()
    wins = total = 0
    kept: list[str] = []
    change: list[dict] = []
    for c in queue:
        r = carry(c, str(h), trial)
        report["runs"].append(r.summary())
        for o in r.outcomes:
            if o.kept:
                wins += o.score.wins; total += o.score.total
                kept.append(f"{o.target} ({c.name})")
                u = json.loads(Path(o.undo_file).read_text())
                change.append({"op": "write", "path": u["path"], "detail": c.text, "undo": o.undo_file})
    report["card"] = str(morning_card(h, name, wins, total, kept, change=change))
    return report
