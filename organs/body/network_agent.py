"""Network: whether the internet is there, and when it is not, which part of the way is broken: this computer, your router, or what lies
behind it. Needs no model.

look says how it is now and which drops were noted. watch is for a schedule, every minute: it looks once and is quiet; while the internet is
gone it stays, so that the length of a drop is known. mend turns this Mac's Wi-Fi off and on, after a yes, and only when that can help.
To see whether somebody answers it opens a connection to three public addresses and closes it again. It sends nothing through it.
"""
import hashlib
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

try:
    from agents.basic_agent import BasicAgent
except ImportError:
    class BasicAgent:
        def __init__(self, name=None, metadata=None):
            self.name, self.metadata = name, metadata

__manifest__ = {
    "schema": "rapp-agent/1.0", "name": "@openrappter/network", "version": "1.0.0", "display_name": "Network",
    "description": "Whether the internet is there, which part of the way fails, and which drops there were.",
    "author": "openrappter", "tags": ["network", "wifi", "internet"], "category": "devtools", "requires_env": [], "dependencies": ["@rapp/basic_agent"],
}

OUTSIDE = (("1.1.1.1", 443), ("8.8.8.8", 443))
NAMED = "github.com"  # Asked by name: numbers can answer while names are not found.
STAY, PAUSE = 45, 5  # seconds: a watch ends before the next minute begins
SHORTEST = 15  # A computer that wakes up needs some seconds to find its network. That is no drop.
GAP = 180  # Longer without a look: it slept or was off, and nobody knows how the internet was.
KEPT, DAYS = 200, 7

WHERE = {
    "here": "This computer was in no network.",
    "link": "This computer was connected, but not over a router that I could ask. That is how a VPN looks.",
    "router": "This computer was in a network, but the router did not answer.",
    "beyond": "The router answered, the internet behind it did not.",
    "names": "The internet answered, but no names were found (DNS).",
}
HELP = {
    "here": "Is Wi-Fi on, or the cable in?",
    "link": "Is a VPN on? Try once without it.",
    "router": "Then it is the Wi-Fi, the cable or the router. See whether the router has power, and go closer to it.",
    "beyond": "Then this computer and its Wi-Fi are not the cause: it is the router or your provider. Look into the router's own log soon after a drop, many keep only "
              "minutes. If it speaks of a flood or DoS limit from the start of the drop, the router shut the door itself. If the line went first, call the provider.",
    "names": "Then the DNS server is the cause, most often the router's own. Starting the router again helps for now.",
}


def answer(message, status="success", **more):
    return json.dumps({"status": status, "message": message, **more}, ensure_ascii=False)


def asks(title, detail, *about):
    """Nothing is done before a yes. The code stands for exactly this: when anything of it changes, the yes no longer counts.
    Only OpenRappter shows a card and keeps the code from the model. Anywhere else the model could say yes for the person, so there it is a no."""
    if os.environ.get("OPENRAPPTER_ASKS") != "1":
        return None, answer(f"{title}\n{detail}\nNothing is done: here nobody can ask the person without the model being able to answer for them. OpenRappter can, with the same words after: openrappter --task", "error")
    code = hashlib.sha256(json.dumps(about, sort_keys=True).encode()).hexdigest()[:16]
    return code, answer(f"{title}\n{detail}\nNothing is done yet. Only when the person says yes: the same call again with approved set to {code}.",
                        "asks", title=title, detail=detail, approved=code)


def said(*cmd):
    try:
        it = subprocess.run(cmd, capture_output=True, text=True, errors="replace", timeout=10, stdin=subprocess.DEVNULL)
        return it.stdout if it.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        return None


# ---- how it is now

def way_out():
    """(address of the router, name of the connection), as far as this computer tells."""
    if sys.platform == "darwin":
        text = said("/sbin/route", "-n", "get", "default") or ""
        gate, link = re.search(r"gateway: (\S+)", text), re.search(r"interface: (\S+)", text)
        return gate and gate[1], link and link[1]
    if sys.platform == "win32":
        gate = re.search(r"^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d\S+)", said("route", "print", "-4", "0.0.0.0") or "", re.M)
        return gate and gate[1], None
    text = ((said("ip", "route", "show", "default") or "").splitlines() or [""])[0]  # The first is the one that is used.
    gate, link = re.search(r"via (\S+)", text), re.search(r"dev (\S+)", text)
    return gate and gate[1], link and link[1]


def opens(host, port):
    try:
        socket.create_connection((host, port), 3).close()
        return True
    except ConnectionRefusedError:
        return port != 443  # Somebody was there. A router asked for a web page counts; on the way out it may be a filter that says no.
    except OSError:
        return False


def router_answers(gate):
    ping = {"darwin": ("/sbin/ping", "-c1", "-t2", gate), "win32": ("ping", "-n", "1", "-w", "2000", gate)}.get(sys.platform, ("ping", "-c1", "-W2", gate))
    text = said(*ping)
    if text is not None and (sys.platform != "win32" or "TTL=" in text.upper()):
        return True
    return opens(gate, 80) or opens(gate, 53)  # Some do not answer a ping.


def reach():
    """(numbers answer, names answer), asked side by side."""
    got, about = {}, [*OUTSIDE, (NAMED, 443)]
    # Looking up a name can hang far longer than any limit here. Such a thread is left behind.
    tasks = [threading.Thread(target=lambda at=at: got.__setitem__(at[0], opens(*at)), daemon=True) for at in about]
    for t in tasks:
        t.start()
    until = time.monotonic() + 5
    for t in tasks:
        t.join(max(0, until - time.monotonic()))
    return any(got.get(host) for host, _ in OUTSIDE), bool(got.get(NAMED))


def see():
    numbers, names = reach()
    if names:  # Where only a company's own way leads out, the numbers may never answer.
        return "ok"
    if numbers:
        return "names"
    gate, link = way_out()
    return ("link" if link else "here") if not gate else "beyond" if router_answers(gate) else "router"


# ---- what was noted

def note_file():
    return Path(os.environ.get("OPENRAPPTER_HOME") or Path.home() / ".openrappter") / "network" / "drops.json"


def number(it):
    """A moment or a count that can be: Python reads NaN and Infinity from such a file, too."""
    return isinstance(it, (int, float)) and not isinstance(it, bool) and 0 <= it < 1e11


def load():
    """What does not fit, damaged or from a later version, is left out: a file that cannot be read must not stop every look from now on."""
    try:
        kept = json.loads(note_file().read_text("utf8"))
    except (OSError, ValueError, RecursionError):
        kept = None
    kept = kept if isinstance(kept, dict) else {}
    spans = lambda key: [d for d in kept[key] if isinstance(d, dict) and number(d.get("from")) and number(d.get("to"))] if isinstance(kept.get(key), list) else []
    gone = kept.get("open")
    fits = isinstance(gone, dict) and number(gone.get("from")) and isinstance(gone.get("kinds"), dict) and gone["kinds"] and all(k in WHERE and number(n) for k, n in gone["kinds"].items())
    since = {"since": kept["since"], "last": kept["last"] if number(kept.get("last")) else kept["since"]} if number(kept.get("since")) else {}
    return {**since, "seen": kept.get("seen") is True, "open": gone if fits else None,
            "drops": [d for d in spans("drops") if isinstance(d.get("kind"), str) and d["kind"] in WHERE], "blind": spans("blind")}


def save(kept, *new):
    """The drops are read again each time: another watch may have written one meanwhile."""
    kept["drops"] = [*(d for d in load()["drops"] if d["from"] not in [n["from"] for n in new]), *new]
    file = note_file()
    file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    handle, name = tempfile.mkstemp(dir=file.parent)
    with os.fdopen(handle, "w", encoding="utf8") as out:
        json.dump({**kept, "drops": kept["drops"][-KEPT:], "blind": kept["blind"][-10 * KEPT:]}, out)
    os.replace(name, file)


def lasted(seconds):
    return f"{seconds:.0f} seconds" if seconds < 90 else f"{seconds / 60:.0f} minutes" if seconds < 5400 else f"{seconds / 3600:.0f} hours"


def moment(at):
    return time.strftime("%a %d %b %H:%M", time.localtime(at))


def mostly(kinds):
    return max(kinds, key=kinds.get)


def history(kept, now):
    if not kept.get("since"):
        return ["I keep no record of drops here yet. The ready-made job \"Is the internet there?\" on the Scheduled jobs page does, once it is switched on."]
    drops = [d for d in kept["drops"] if d["to"] > now - DAYS * 86400]
    lines = [] if now - kept.get("last", 0) <= GAP else [f"Nobody has watched since {moment(kept['last'])}: is that job still on?"]
    begun = max(kept["since"], now - DAYS * 86400)
    blind = sum(max(0, g["to"] - max(g["from"], begun)) for g in kept["blind"])
    if blind > 3600:
        lines.insert(0, f"For about {lasted(blind)} of that nobody looked: this computer slept or was off, or the job was.")
    if not drops:
        return [f"No drop was noted since {moment(begun)}.", *lines]
    kinds = {}
    for d in drops:
        kinds[d["kind"]] = kinds.get(d["kind"], 0) + 1
    worst = mostly(kinds)
    shown = [f"- {moment(d['from'])}, about {lasted(d['to'] - d['from'])}: {WHERE[d['kind']]}" for d in drops[-5:]]
    return [f"Since {moment(begun)} the internet was gone {len(drops)} time{'s' if len(drops) > 1 else ''}{', the last 5' if len(drops) > 5 else ''}:", *shown, HELP[worst], *lines]


def watch():
    kept, until = load(), time.monotonic() + STAY  # The clock of the day can be set while this waits.
    while True:
        kind, now = see(), time.time()
        kept.setdefault("since", now)
        gone, before = kept.get("open"), kept.get("last", now)
        if not 0 <= now - before <= GAP:
            gone = None
            if now > before:
                kept["blind"].append({"from": before, "to": now})
        kept["last"] = now
        if kind == "ok":
            kept.update(open=None, seen=True)
            if gone and now - gone["from"] >= SHORTEST:
                drop = {"from": gone["from"], "to": now, "kind": mostly(gone["kinds"])}
                save(kept, drop)
                return answer(f"The internet is back. It was gone for about {lasted(now - gone['from'])}, from {moment(gone['from'])}. {WHERE[drop['kind']]} {HELP[drop['kind']]}")
            save(kept)
            return answer("The internet answers.", quiet=True)
        if not kept.get("seen"):  # Somewhere without internet, or behind a wall that lets none of these through. That is no drop.
            save(kept)
            return answer("The internet has not answered since I watch.", quiet=True)
        gone = gone or {"from": now, "kinds": {}}
        gone["kinds"][kind] = gone["kinds"].get(kind, 0) + 1
        kept["open"] = gone
        save(kept)
        if time.monotonic() + PAUSE >= until:
            return answer(f"The internet is gone since {moment(gone['from'])}.", quiet=True)
        time.sleep(PAUSE)


# ---- what this computer can do about it

def wifi():
    """Name of the Wi-Fi on this Mac."""
    found = re.search(r"Hardware Port: Wi-Fi\s+Device: (\S+)", said("/usr/sbin/networksetup", "-listallhardwareports") or "") if sys.platform == "darwin" else None
    return found and found[1]


def mend(approved):
    if os.environ.get("OPENRAPPTER_FOR_MEMBER") == "1":
        return answer("Not from another computer: without its Wi-Fi this one could not answer you any more.", "error")
    kind = see()
    if kind == "ok":
        return answer("The internet answers. There is nothing to mend.")
    if kind in ("beyond", "names"):
        return answer(f"{WHERE[kind]} Nothing on this computer mends that. {HELP[kind]}", "error")
    card, (_, link) = wifi(), way_out()
    if not card or (link and link != card):  # On a cable the Wi-Fi is not the way.
        return answer(f"{WHERE[kind]} {HELP[kind]}", "error")
    code, question = asks("Turn Wi-Fi off and on again?", "This computer is without a network for some seconds. Nothing else is changed.", "mend", card)
    if not code or approved != code:
        return question
    # An agent can be ended at any moment, and this Mac may be reached only over its Wi-Fi. So a program of its own turns it on in any case.
    subprocess.Popen(("/bin/sh", "-c", 'sleep 10; exec /usr/sbin/networksetup -setairportpower "$1" on', "sh", card), start_new_session=True,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    said("/usr/sbin/networksetup", "-setairportpower", card, "off")
    try:
        time.sleep(3)
    finally:
        on = said("/usr/sbin/networksetup", "-setairportpower", card, "on")
    if on is None:
        return answer("Wi-Fi could not be turned on again. Turn it on in the menu bar.", "error")
    for _ in range(6):
        time.sleep(PAUSE)
        kind = see()
        if kind == "ok":
            return answer("Wi-Fi was off and on again, and the internet answers.")
    return answer(f"Wi-Fi was off and on again, and it did not help. {WHERE[kind]} {HELP[kind]}", "error")


class NetworkAgent(BasicAgent):
    def __init__(self):
        self.name = "Network"
        self.metadata = {"name": self.name, "description": "The internet and Wi-Fi of the computer you live on. look: whether it answers, which part of the way fails (this computer, the router, or the provider), "
                                                           "and when it dropped. mend: turns Wi-Fi off and on; it asks first. watch is for a schedule.",
                         "asks_first": ["mend"], "takes_seconds": 240,
                         "parameters": {"type": "object", "properties": {"action": {"type": "string", "enum": ["look", "watch", "mend"], "description": "look changes nothing"},
                                        "approved": {"type": "string", "description": "The code from the first call, only after the person said yes."}}, "required": []}}
        super().__init__(self.name, self.metadata)

    def perform(self, action="look", approved="", **kwargs):
        if action == "watch":
            return watch()
        if action == "mend":
            return mend(approved)
        kind = see()
        now = "The internet answers." if kind == "ok" else f"Right now the internet cannot be used. {WHERE[kind]} {HELP[kind]}"
        return answer("\n".join([now, *history(load(), time.time())]), well=kind == "ok")


if __name__ == "__main__":
    print(json.loads(NetworkAgent().perform(**json.loads(sys.argv[1] if len(sys.argv) > 1 else "{}")))["message"])
