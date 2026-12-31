"""OpenRappter for any app, in one file without dependencies. Copy it beside your app. Python 3.9 or newer.

    ask(text)                 what OpenRappter says, or None
    card(question, choices)   what the owner picked, or None
    fault(what)               writes down that something in this app went wrong

Without OpenRappter on the machine each returns None or False, and nothing is raised. See docs/apps.md.
"""
import hashlib
import http.client
import json
import math
import os
import re
import sys
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit

__all__ = ["ask", "card", "fault"]


def _home():
    return Path(os.environ.get("OPENRAPPTER_HOME") or "~/.openrappter").expanduser()


def _read(path):
    try:
        return json.loads(Path(path).read_text("utf-8"))
    except (OSError, ValueError, RecursionError):
        return None


def _write(path, value, new=False):
    """Whole or not at all, for this user only."""
    temporary = path.with_name(f"{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as out:
            json.dump(value, out)
        if new:
            os.link(temporary, path)
        else:
            os.replace(temporary, path)
    finally:
        try:
            os.unlink(temporary)
        except OSError:
            pass


# ---- ask ----

def _doors():
    named = os.environ.get("OPENRAPPTER_MIND")
    if named:
        return [named]
    doors = []
    try:
        doors.append("http://127.0.0.1:%d" % int((_home() / "mind" / "port").read_text("utf-8").strip()))
    except (OSError, ValueError):
        pass
    return doors + ["http://127.0.0.1:7071"]


def _call(door, path, body, seconds):
    """One request to this machine. It follows no redirect and uses no proxy."""
    url = urlsplit(door)
    if url.scheme != "http" or not re.fullmatch(r"localhost|::1|127(\.\d{1,3}){3}", url.hostname or ""):
        return None
    end = time.monotonic() + seconds
    line = http.client.HTTPConnection(url.hostname, url.port or 80, timeout=seconds)
    try:
        data = None if body is None else json.dumps(body).encode("utf-8")
        line.request("GET" if body is None else "POST", url.path.rstrip("/") + path, data, {"Content-Type": "application/json"})
        socket, answer, whole = line.sock, line.getresponse(), b""
        while True:
            left = end - time.monotonic()
            if left <= 0 or len(whole) > 8_000_000:
                return None
            if socket:
                socket.settimeout(left)
            part = answer.read1(65536)
            if not part:
                break
            whole += part
        value = json.loads(whole)
        return value if answer.status == 200 and isinstance(value, dict) else None
    finally:
        line.close()


def _ours(well):
    """Whether /health is the gateway's or a brainstem's. Another program can be well on that port too, and must not get the text."""
    if not well or not all(isinstance(well.get(key), str) for key in ("status", "version")):
        return False
    checks = well.get("checks")
    return isinstance(well.get("soul") or well.get("brainstem_dir"), str) or isinstance(checks, dict) and isinstance(checks.get("gateway"), bool)


def ask(text, session=None, wait=120):
    """Ask OpenRappter. Returns its words, or None when nobody answers within `wait` seconds.

    The same `session` (any text) continues a conversation. The words may end with a note about who wrote them.
    """
    try:
        for door in _doors():
            try:
                well = _call(door, "/health", None, min(2, wait))
            except Exception:
                continue
            if not _ours(well):
                continue
            body = {"user_input": str(text)}
            if session:
                body["session_id"] = str(session)
                body["message"] = str(text)  # By this name a conversation goes on from what is kept there.
            said = (_call(door, "/chat", body, wait) or {}).get("response")
            return said if isinstance(said, str) and said else None
    except Exception:
        pass
    return None


# ---- card ----

# Neither line writes standIn when the owner answered; `by` then names the way the answer came. Any other name is no owner.
_OWNER = re.compile(r"(app|gateway|cli|menubar|([\w.-]+-)?imessage)( via .+)?|the person(, on .+)?", re.I)


def _answer(folder, name, labels):
    """The answer in the form both lines write. Words without a numbered choice are a note, not an answer."""
    for place in (folder, folder / "archive"):
        said = _read(place / f"{name}.answer.json")
        if not isinstance(said, dict) or said.get("v") != 1 or said.get("id") != name:
            continue
        choice = said.get("choice")
        if type(choice) is not int or not 1 <= choice <= len(labels):
            continue
        by, stand_in = str(said.get("by") or ""), said.get("standIn")
        return {"choice": choice, "label": labels[choice - 1], "by": by,
                "standIn": stand_in is not False and (stand_in is not None or not _OWNER.fullmatch(by))}
    return None


def card(question, choices, wait=300, detail=None, app=None):
    """Ask the owner to pick one of 1 to 9 choices. Waits up to `wait` seconds, then takes the card back.

    Returns {"choice": 1.., "label", "by", "standIn"}, or None when nobody picked. `standIn` is True unless
    the answer says it is the owner's: for what only the owner may decide, treat that as no answer. `app` is who asks.
    It cannot tell whether anything is running that shows the card, so it waits the whole time when nothing is.
    """
    path = None
    try:
        labels = [str(choice) for choice in choices]
        wait = float(wait)
        named = os.environ.get("OPENRAPPTER_NEEDS_DIR")
        folder = Path(named).expanduser() if named else _home() / "needs"
        if not 1 <= len(labels) <= 9 or not math.isfinite(wait) or not (named or _home().is_dir()):
            return None
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        name, now = "app-" + uuid.uuid4().hex, time.time()
        asked = {"v": 1, "id": name, "title": str(question), "opts": [{"label": label} for label in labels],
                 "source": str(app or _app()), "class": "other", "created": now, "expires": now + wait}
        if detail:
            asked["ctx"] = str(detail)
        path = folder / f"{name}.json"
        _write(path, asked, new=True)
        end = time.monotonic() + wait
        while True:
            said = _answer(folder, name, labels)
            left = end - time.monotonic()
            if said or left <= 0:
                break
            time.sleep(min(0.25, left))
        if said:
            path = None
        return said
    except Exception:
        return None
    finally:
        if path:
            try:
                path.unlink()
            except OSError:
                pass


# ---- fault ----

def _app():
    """The name in the nearest openrappter.json above the program that runs, else its folder's name."""
    main = getattr(sys.modules.get("__main__"), "__file__", None)
    start = Path(main).resolve().parent if main else Path.cwd()
    for folder in (start, *start.parents):
        about = _read(folder / "openrappter.json")
        if isinstance(about, dict) and isinstance(about.get("name"), str) and about["name"].strip():
            return about["name"].strip()
    return start.name or "app"


def fault(what, detail="", app=None):
    """Write down that something in this app went wrong, for the builder's next turn on it. True when written.

    Say the same `what` for the same fault: it is then counted, not written again. Leave out what is private.
    It is a file in OpenRappter's home and this file sends it nowhere; the builder shows it to its assistant.
    """
    try:
        what, detail = " ".join(str(what).split())[:200].strip(), str(detail or "")[:2000]
        slug = re.sub("[^a-z0-9]+", "-", str(app or _app()).lower()).strip("-")[:40]
        if not what or not slug or not _home().is_dir():
            return False
        folder = _home() / "app-faults" / slug
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        path = folder / (hashlib.sha256(what.encode("utf-8")).hexdigest()[:12] + ".json")
        before, now = _read(path), time.time()
        if not isinstance(before, dict):
            before = {}
            if len(list(folder.glob("*.json"))) >= 100:
                return False
        count = before.get("count")
        _write(path, {"v": 1, "app": slug, "what": what, "detail": detail or str(before.get("detail") or "")[:2000],
                      "first": before.get("first") or now, "last": now, "count": count + 1 if type(count) is int and count > 0 else 1})
        return True
    except Exception:
        return False
