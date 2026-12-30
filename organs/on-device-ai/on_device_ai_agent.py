"""On-Device AI: this Brainstem thinks with an AI that runs on this Mac, beside GitHub Copilot, and keeps thinking when
the internet is gone.

One file, nothing else needed. Drop it in a Brainstem's agents/ folder, or in ~/.openrappter/agents, and it is live on the
next message.
  get_ready   while there is internet: fetch the engine and the model (about 26 GB), check every file against a pinned
              SHA-256, start the engine at login and test it. Safe to interrupt and repeat; it carries on where it was.
  (then)      the model is in the model list, beside Copilot's. With no internet, or no GitHub sign-in, chats are
              answered on this Mac by themselves.
  drill       the proof: a throwaway copy of this Brainstem must answer, use a tool, remember and stream while its
              internet is cut off.
From a Mac with nothing on it, all of that in one go:  python3 on_device_ai_agent.py --install

In OpenRappter get_ready also sets the model as the backup of the cloud, unless another local model is set already
(~/.openrappter/local-model.json, as `openrappter local` does), and the drill asks the engine with the internet cut off.

brainstem.py is never edited. In memory only, and undone by removing this file, it wraps:
  requests.get, requests.post   Grail's own Copilot calls; every other call passes straight through
  get_github_token              answers only when there is no GitHub sign-in at all
  AVAILABLE_MODELS              one entry added
Two promises. A chat sent to the on-device model never goes to the cloud, even when that model fails. A chat meant for
Copilot is answered here only when the internet cannot be reached, and the answer is credited to this model.

Settings (optional): ON_DEVICE_AI_HOME, a folder for the engine, model and records; ON_DEVICE_AI_PORT, default 8090;
HF_ENDPOINT, a Hugging Face mirror.
"""
import hashlib
import http.client
import json
import os
import plistlib
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import types
import urllib.error
import urllib.request
from pathlib import Path

try:
    import requests
except ImportError:  # run by hand with a Python that lacks it; only the part inside a Brainstem needs it
    requests = None

try:
    from agents.basic_agent import BasicAgent
except ImportError:
    try:
        from basic_agent import BasicAgent
    except ImportError:
        class BasicAgent:
            def __init__(self, name=None, metadata=None):
                self.name, self.metadata = name, metadata

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@kody-w/on_device_ai_agent",
    "version": "1.1.0",
    "display_name": "On-Device AI",
    "description": "Gives a Brainstem or OpenRappter an AI that runs on this Mac, beside GitHub Copilot, and keeps it answering with no internet.",
    "author": "Kody Wildfeuer",
    "tags": ["offline", "local-model", "on-device", "provider"],
    "category": "core",
    "quality_tier": "experimental",
    "requires_env": [],
    "dependencies": ["@rapp/basic_agent"],
}

# ---- what is fetched: pinned, so what runs offline is exactly what was tested -----------------------------------------
MODEL_ID = "on-device/qwen4-35b"
MODEL_NAME = "Qwen4 35B Uncensored (on this Mac, works offline)"
ENGINE_MODEL = "OpenferenceLabs/Qwen4-35B-A3B-Uncensored-GGUF:IQ3_XXS"
GGUF, EYES = "Qwen4-35B-A3B-Uncensored-IQ3_XXS.gguf", "mmproj-Qwen4-35B-A3B-Uncensored-BF16.gguf"
_QWEN = "OpenferenceLabs/Qwen4-35B-A3B-Uncensored-GGUF/resolve/b3fc048ab14e14896585cf967b8e99486e905fac/"
_DRAFT = "incoai/Qwen4-35B-A3B-DFlash2/resolve/c5a9152602aa9af9165e518f1df3aa09688217fe/"
FILES = (  # path here, address on Hugging Face, bytes, SHA-256
    ("draft/config.json", _DRAFT + "config.json", 2072,
     "62812584d0cb5a1824a8141d7996cd546a97df952fe785a8e6e0c07e96a0801f"),
    ("draft/model.safetensors", _DRAFT + "model.safetensors", 790326328,
     "9b707b7f542bedc150929ccaa303f1d9a86214d9ea8dabdb24f09189373881a1"),
    (EYES, _QWEN + EYES, 902822048, "93a1b99caf4dd26f96d55dc4e911d97af5969326955e923fbef697943d5f016c"),
    (GGUF, _QWEN + GGUF, 25363502400, "4609a40b328ed072a5e111ab473742891848150036546c04251dfcd6b110b556"),
)
ENGINE_FOLDER = "splash-1.9.2-arm64-macos26"
ENGINE_FILE = ("https://github.com/incoai/splash/releases/download/1.9.2/" + ENGINE_FOLDER + ".tar.gz", 127448180,
               "1fd96f5e4d5b213935544f7e42aefe32bd24be57c0cc1a780292638e532b419c")
SETTINGS = ("--max-memory 10G --max-context 147441 --kv-format nvfp4 --persistent-cache --max-cache-disk 8G "
            "--idle-release off --default-reasoning-effort low --max-concurrent-requests 1 --activations bf16").split()
SPARE = 10_000_000_000  # never fill the disk past this
INSTALLER = "curl -fsSL https://kody-w.github.io/rapp-installer/install.sh | bash"  # Grail's own, for a Mac with no Brainstem

PORT = int(os.environ.get("ON_DEVICE_AI_PORT") or 8090)
ROOT = Path(os.environ.get("ON_DEVICE_AI_HOME") or Path.home() / "Library/Application Support/Splash-Models")
MODEL_DIR = ROOT / "Qwen4-35B-A3B-Uncensored-IQ3_XXS"
ENGINE_URL = f"http://127.0.0.1:{PORT}"
LABEL = "com.rapp.splash-serve" + ("" if PORT == 8090 else f"-{PORT}")
PLIST = Path.home() / f"Library/LaunchAgents/{LABEL}.plist"
OPENRAPPTER = Path(os.environ.get("OPENRAPPTER_HOME") or Path.home() / ".openrappter")
IN_OPENRAPPTER = Path(__file__).resolve().parent == (OPENRAPPTER / "agents").resolve()
_LOCAL = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # this Mac talking to itself: never through a proxy


# ---- what is on this computer -----------------------------------------------------------------------------------------
def _whole(item):
    try:  # a file only gets its real name after its SHA-256 matched, so its size is enough here
        return (MODEL_DIR / item[0]).stat().st_size == item[2]
    except OSError:
        return False


def _engine():
    own = ROOT / "engine" / ENGINE_FOLDER
    if (own / "install/launcher.py").exists():
        return [str(own / "python/bin/python3"), "-s", "-u", str(own / "install/launcher.py")]
    brew = shutil.which("splash")
    found = re.search(r"/splash/(\d+)\.(\d+)\.(\d+)", os.path.realpath(brew)) if brew else None
    return [brew] if found and tuple(map(int, found.groups())) >= (1, 9, 2) else None


def _installed():
    return all(_whole(i) for i in FILES) and bool(_engine() or PLIST.exists())


def _ready(wait=2):
    try:
        return _LOCAL.open(ENGINE_URL + "/ready", timeout=wait).status == 200
    except (OSError, http.client.HTTPException):
        return False


def _launchctl(*args):
    return subprocess.run(["launchctl", *args], capture_output=True, text=True).returncode == 0


def _awake(wait=90):
    """Is the engine answering? If it stopped, start it again and give it time to load."""
    if _ready():
        return True
    me = f"gui/{os.getuid()}"
    if not _installed() or not (_launchctl("kickstart", f"{me}/{LABEL}") or
                                (PLIST.exists() and _launchctl("bootstrap", me, str(PLIST)))):
        return False
    stop = time.time() + wait
    while time.time() < stop:
        if _ready():
            return True
        time.sleep(1)
    return False


def _read(name):
    try:
        return json.loads((ROOT / name).read_text())
    except (OSError, ValueError):
        return {}


def _write(name, data):
    ROOT.mkdir(parents=True, exist_ok=True)
    fresh = ROOT / (name + ".new")
    fresh.write_text(json.dumps(data, indent=1))
    os.replace(fresh, ROOT / name)


# ---- inside the Brainstem: one more model, and a brain that outlives the internet -------------------------------------
HERE = "http://on-device-ai.invalid"          # stands in for Copilot's address; never looked up
NO_SIGN_IN = "on-device-ai-no-sign-in"        # stands in for a GitHub sign-in that does not exist; never sent anywhere
NO_INTERNET, BY_CHOICE = "on-device-ai-no-internet", "on-device-ai-by-choice"
ENTRY = {"id": MODEL_ID, "name": MODEL_NAME, "available": True, "model_picker_enabled": True,
         "capabilities": {"type": "chat"}, "supported_endpoints": ["/chat/completions"]}


def _kernel():
    for name in ("__main__", "brainstem"):
        k = sys.modules.get(name)
        if all(hasattr(k, a) for a in ("AVAILABLE_MODELS", "MODEL", "get_github_token", "_copilot_token_cache")):
            return k
    return None


def _reply(status, payload):
    r = requests.models.Response()
    r.status_code, r.encoding = status, "utf-8"
    r._content, r._content_consumed = json.dumps(payload).encode(), True
    r.headers["Content-Type"] = "application/json"
    return r


def _error(status, text):
    return _reply(status, {"error": {"message": text}})


def _session(why):
    return _reply(200, {"token": why, "endpoints": {"api": HERE}, "expires_at": int(time.time()) + 90})  # Grail uses it for 30 s


def _bearer(kw):
    return str((kw.get("headers") or {}).get("Authorization", "")).split(" ")[-1]


def _lost(slot):
    slot.down = slot.looked = time.time()


def _offline(slot):
    """True while the internet is known to be out. Looks again at most every 20 seconds, for at most 2.5."""
    if slot.down and time.time() - slot.looked > 20:
        slot.looked, back = time.time(), []

        def look():
            try:
                slot.get("https://api.github.com", timeout=2)
                back.append(True)
            except Exception:
                pass
        t = threading.Thread(target=look, daemon=True)
        t.start()
        t.join(2.5)
        if back:
            slot.down = 0
    return bool(slot.down)


def _token(slot):
    """The real sign-in when there is one. With none, this model is the only one there is, so it is also the one chosen."""
    k, found = slot.kernel, slot.token()
    if found:
        if slot.was and k.MODEL == MODEL_ID and getattr(k, "_load_sticky_model", lambda: None)() != MODEL_ID:
            k.MODEL = slot.was
        slot.was = None
    elif _installed():
        if k.MODEL != MODEL_ID:
            slot.was, k.MODEL = k.MODEL, MODEL_ID
        found = NO_SIGN_IN
    return found


def _exchange(slot, url, *a, **kw):
    """Grail fetches a Copilot session before it will use any model. Let it; stand in only where that cannot work."""
    if _bearer(kw) == NO_SIGN_IN:
        return _session(NO_SIGN_IN)
    if not _installed():
        return slot.get(url, *a, **kw)
    if _offline(slot):
        return _session(NO_INTERNET)
    try:
        r = slot.get(url, *a, **kw)
    except requests.exceptions.RequestException:
        _lost(slot)
        return _session(NO_INTERNET)
    return _session(BY_CHOICE) if r.status_code != 200 and slot.kernel.MODEL == MODEL_ID else r


def _get(slot, url, *a, **kw):
    u = str(url)
    if u.endswith("/copilot_internal/v2/token"):
        return _exchange(slot, url, *a, **kw)
    if u == HERE + "/models":  # offline but signed in: "not now", so Grail keeps its list and asks again later
        return _reply(200, {"data": [ENTRY]}) if _bearer(kw) == NO_SIGN_IN else _error(503, "no internet")
    r = slot.get(url, *a, **kw)
    if r.status_code == 200 and u == f"{slot.kernel._copilot_token_cache.get('endpoint')}/models" and _installed():
        try:
            data = r.json()
            models = data if isinstance(data, list) else data.get("data", data.get("models"))
            models.append(ENTRY)
            r._content = json.dumps(data).encode()
        except (ValueError, AttributeError):
            pass
    return r


def _post(slot, url, *a, **kw):
    body, base = kw.get("json"), str(url)[:-len("/chat/completions")]
    if not (str(url).endswith("/chat/completions") and isinstance(body, dict)
            and base in (HERE, slot.kernel._copilot_token_cache.get("endpoint"))):
        return slot.post(url, *a, **kw)  # not Grail's own model call
    if body.get("model") == MODEL_ID:
        return _think(slot, body, kw)
    if base == HERE:
        if _bearer(kw) == NO_SIGN_IN:
            return _think(slot, body, kw, "Not signed in to GitHub Copilot")
        if _offline(slot):
            return _think(slot, body, kw, "No internet right now")
        return _error(401, "the internet is back")  # Grail answers 401 by fetching a real session and sending this again
    if not _offline(slot):
        try:
            return slot.post(url, *a, **kw)
        except requests.exceptions.ConnectionError:
            if not _installed():
                raise
            _lost(slot)
    return _think(slot, body, kw, "No internet right now")


def _for_small(tools):
    """Grail's memory tools have an optional user_guid. Its notes say that it is stripped, but since 0.5 its code does not do it. A small
    model makes one up now and then, and that memory is kept where nobody will look. So it is not shown the field."""
    def plain(tool):
        f = tool.get("function") or {}
        p = f.get("parameters") or {}
        if "user_guid" not in (p.get("properties") or {}) or "user_guid" in (p.get("required") or []):
            return tool
        return dict(tool, function=dict(f, parameters=dict(p, properties={k: v for k, v in p["properties"].items() if k != "user_guid"})))
    return [plain(t) for t in tools]


def _think(slot, body, kw, why=""):
    """Answer on this Mac, or not at all. Grail reacts to 400, 429, 500, 502 and 503 by sending the same chat to its cloud
    models, so a failure here is only ever 422 or 504."""
    if not _awake(wait=0 if time.time() - slot.stuck < 60 else 90):
        slot.stuck = time.time()
        return _error(504, "The AI on this Mac is not answering. This chat was not sent to the cloud.")
    stream = bool(kw.get("stream"))
    ask = dict(body, model=ENGINE_MODEL)
    if ask.get("tools"):
        ask["tools"] = _for_small(ask["tools"])
    ask.setdefault("max_tokens", 5000)
    ask.setdefault("thinking_token_budget", 3000)  # without it, a hard question can use every token on thinking and answer nothing
    try:
        r = slot.post(ENGINE_URL + "/v1/chat/completions", json=ask, stream=stream, timeout=(5, 900), proxies={"http": None})
    except requests.exceptions.RequestException as e:
        return _error(504, f"The AI on this Mac stopped answering ({type(e).__name__}). This chat was not sent to the cloud.")
    if r.status_code != 200:
        return _error(422 if r.status_code < 500 else 504, f"The AI on this Mac could not answer: {r.text[:300]}")
    body["model"] = MODEL_ID  # Grail reports this one as the model that answered
    if stream and why and (body.get("messages") or [{}])[-1].get("role") == "user":
        lines = r.iter_lines  # a streamed reply cannot carry another model's name, so it says it in words, once

        def with_note(*a, **k):
            yield "data: " + json.dumps({"choices": [{"index": 0, "delta": {
                "content": f"_{why}, so this is the AI on this Mac._\n\n"}}]})
            yield from lines(*a, **k)
        r.iter_lines = with_note
    return r


def _connect():
    """Runs each time Grail loads this file. The wrappers go on once; the newest copy of this file answers them."""
    k = _kernel()
    if not (k and requests):
        return
    slot = getattr(requests, "_on_device_ai", None)
    if slot is None:
        slot = types.SimpleNamespace(get=requests.get, post=requests.post, token=k.get_github_token,
                                     down=0, looked=0, stuck=0, was=None, kernel=k)

        def on():
            return os.path.exists(slot.file)
        requests._on_device_ai = slot
        requests.get = lambda url, *a, **kw: slot.code._get(slot, url, *a, **kw) if on() else slot.get(url, *a, **kw)
        requests.post = lambda url, *a, **kw: slot.code._post(slot, url, *a, **kw) if on() else slot.post(url, *a, **kw)
        k.get_github_token = lambda: slot.code._token(slot) if on() else slot.token()
    slot.file = os.path.abspath(__file__)
    slot.code = types.SimpleNamespace(_get=_get, _post=_post, _token=_token)
    if _installed() and MODEL_ID not in [m.get("id") for m in k.AVAILABLE_MODELS]:
        k.AVAILABLE_MODELS.append(dict(ENTRY))


# ---- inside OpenRappter: it asks the engine itself, once its settings name it --------------------------------------------
def _settings():
    try:
        now = json.loads((OPENRAPPTER / "local-model.json").read_text())
        return now if isinstance(now, dict) and now.get("url") else None
    except (OSError, ValueError):
        return None


def _ours(now):
    return bool(now) and now["url"].rstrip("/") == ENGINE_URL + "/v1"


def _adopt(only):
    """Only: never ask the cloud. Else the cloud goes first and this model answers when that cannot. Sharing stays as it was."""
    now = _settings()
    fresh = OPENRAPPTER / "local-model.json.new"
    fresh.write_text(json.dumps({"url": ENGINE_URL + "/v1", "model": ENGINE_MODEL, "only": only,
                                 "share": _ours(now) and now.get("share") is True}, indent=2) + "\n")
    fresh.chmod(0o600)
    os.replace(fresh, OPENRAPPTER / "local-model.json")


# ---- getting ready: runs by itself in the background, one step at a time ----------------------------------------------
def _alive(pid):
    try:
        os.kill(int(pid), 0)
        return True
    except (OSError, TypeError, ValueError):
        return False


def _job():
    j = _read("job.json")
    if j and not j.get("done") and not _alive(j.get("pid")) and time.time() - j.get("started", 0) > 10:
        j.update(done=True, error=j.get("error") or "it stopped before it finished; ask again and it carries on")
    return j


def _say(step, **more):
    j = _read("job.json")
    j.update(pid=os.getpid(), step=step, at=int(time.time()), **more)
    _write("job.json", j)
    print(step, flush=True)


_LOCK = None


def _alone():
    """One worker on this computer at a time: two downloads into one file would spoil it. The lock goes when its process does."""
    global _LOCK
    if _LOCK is None:
        import fcntl
        ROOT.mkdir(parents=True, exist_ok=True)
        lock = open(ROOT / "job.lock", "w")
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            lock.close()
            raise RuntimeError("it is already being worked on; ask how far it is")
        _LOCK = lock


def _start(job, *args):
    j = _job()
    if j and not j.get("done"):
        return {"ok": True, "state": "working", "summary": f"Already working: {j.get('step')}"}
    ROOT.mkdir(parents=True, exist_ok=True)
    clean = {k: v for k, v in os.environ.items() if k not in ("GITHUB_TOKEN", "GH_TOKEN")}
    _write("job.json", {"job": job, "step": "starting", "started": int(time.time())})
    with open(ROOT / "job.log", "a") as log:
        subprocess.Popen([sys.executable, os.path.abspath(__file__), job, *args], stdin=subprocess.DEVNULL,
                         stdout=log, stderr=log, start_new_session=True, env=clean)
    return None


def _cannot():
    """Why this computer cannot run it, or None."""
    def ask(*cmd):
        return subprocess.run(cmd, capture_output=True, text=True).stdout.strip()
    if sys.platform != "darwin" or ask("sysctl", "-n", "hw.optional.arm64") != "1":
        return "it needs a Mac with Apple silicon"
    chip = re.search(r"Apple M(\d+)", ask("sysctl", "-n", "machdep.cpu.brand_string"))
    if chip and int(chip.group(1)) < 3:
        return f"it needs an M3 or newer, and this is an M{chip.group(1)}"
    mac = ask("sw_vers", "-productVersion")
    if tuple(int(x) for x in mac.split(".")[:2]) < (26, 4):
        return f"it needs macOS 26.4 or newer, and this is {mac}"
    if int(ask("sysctl", "-n", "hw.memsize") or 0) < 16_000_000_000:
        return "it needs 16 GB of memory"
    return None


def _sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(8 << 20), b""):
            h.update(block)
    return h.hexdigest()


def _fetch(what, url, dest, size, sha):
    """Download with resume. The file gets its real name only after its SHA-256 matches."""
    part = dest.with_name(dest.name + ".partial")
    dest.parent.mkdir(parents=True, exist_ok=True)
    tries, said = 0, 0
    while True:
        have = part.stat().st_size if part.exists() else 0
        if have >= size:
            break
        before = have
        try:
            ask = urllib.request.Request(url, headers={"Range": f"bytes={have}-", "User-Agent": "on-device-ai/1"})
            with urllib.request.urlopen(ask, timeout=60) as r:
                again = r.status == 206
                have = have if again else 0
                with open(part, "ab" if again else "wb") as f:
                    for block in iter(lambda: r.read(4 << 20), b""):
                        f.write(block)
                        have, tries = have + len(block), 0
                        if time.time() - said > 3:
                            said = time.time()
                            _say(f"downloading {what}: {100 * have // size}% of {size / 1e9:.1f} GB")
            if have == before:
                raise ConnectionError("nothing arrived")
        except (OSError, http.client.HTTPException) as e:
            if getattr(e, "code", 0) in (401, 403, 404, 410):
                raise RuntimeError(f"{what} is no longer at its address (HTTP {e.code})")
            tries += 1
            if tries > 7:
                raise RuntimeError("the internet keeps dropping; ask again when it is back and this carries on where it was")
            _say(f"the connection dropped while downloading {what}; trying again")
            time.sleep(min(30, 2 ** tries))
    _say(f"checking {what}")
    if _sha(part) != sha:
        part.unlink()
        raise RuntimeError(f"{what} did not match its published checksum, so it was thrown away")
    os.replace(part, dest)


def _service():
    log = str(Path.home() / f"Library/Logs/Splash/serve{'' if PORT == 8090 else '-%d' % PORT}.log")
    return {
        "Label": LABEL,
        "ProgramArguments": _engine() + ["serve", "--model", ENGINE_MODEL, "--model-dir", str(MODEL_DIR / GGUF),
                                         "--mmproj", str(MODEL_DIR / EYES), "--draft-model", str(MODEL_DIR / "draft"),
                                         "--port", str(PORT)] + SETTINGS,
        "EnvironmentVariables": {"PATH": "/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"},
        "RunAtLoad": True, "KeepAlive": {"SuccessfulExit": False}, "ThrottleInterval": 60, "ProcessType": "Interactive",
        "StandardOutPath": log, "StandardErrorPath": log}


def _serve():
    """Have macOS start the engine at login and restart it if it crashes. Leaves a service that is already right alone."""
    want, me = _service(), f"gui/{os.getuid()}"
    try:
        have = plistlib.loads(PLIST.read_bytes())
    except (OSError, plistlib.InvalidFileException):
        have = None
    loaded = _launchctl("print", f"{me}/{LABEL}")
    if have == want and loaded:
        return
    if not loaded:
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", PORT)) == 0:
                raise RuntimeError(f"another program is using port {PORT}; stop it, or set ON_DEVICE_AI_PORT")
    if have and have != want:
        PLIST.with_suffix(".plist.before").write_bytes(PLIST.read_bytes())
    if loaded:
        _launchctl("bootout", f"{me}/{LABEL}")
        time.sleep(5)
    Path(want["StandardOutPath"]).parent.mkdir(parents=True, exist_ok=True)
    PLIST.parent.mkdir(parents=True, exist_ok=True)
    PLIST.write_bytes(plistlib.dumps(want, sort_keys=False))
    if not _launchctl("bootstrap", me, str(PLIST)):
        raise RuntimeError("macOS would not start the engine; see " + str(PLIST))


def _ask_engine(text):
    body = {"model": ENGINE_MODEL, "max_tokens": 400, "messages": [{"role": "user", "content": text}]}
    ask = urllib.request.Request(ENGINE_URL + "/v1/chat/completions", json.dumps(body).encode(), {"Content-Type": "application/json"})
    return json.load(_LOCAL.open(ask, timeout=300))["choices"][0]["message"]["content"].strip()


def _download():
    _alone()
    need = [i for i in FILES if not _whole(i)]
    bytes_left = sum(i[2] for i in need) + (0 if _engine() else 5 * ENGINE_FILE[1])
    bytes_left -= sum(p.stat().st_size for p in MODEL_DIR.rglob("*.partial")) if MODEL_DIR.exists() else 0
    ROOT.mkdir(parents=True, exist_ok=True)
    room = shutil.disk_usage(ROOT).free - SPARE
    if bytes_left > 0 and room < bytes_left:
        raise RuntimeError(f"The disk needs {(bytes_left - room) / 1e9:.0f} GB more room first (or set ON_DEVICE_AI_HOME to a bigger drive)")
    if not _engine():
        url, size, sha = ENGINE_FILE
        pack = ROOT / "engine" / (ENGINE_FOLDER + ".tar.gz")
        _fetch("the engine", url, pack, size, sha)
        _say("unpacking the engine")
        with tempfile.TemporaryDirectory(dir=ROOT / "engine") as t:
            subprocess.run(["tar", "-xzf", str(pack), "-C", t], check=True)
            os.replace(Path(t) / ENGINE_FOLDER, ROOT / "engine" / ENGINE_FOLDER)
        pack.unlink()
    mirror = (os.environ.get("HF_ENDPOINT") or "https://huggingface.co").rstrip("/")
    for path, address, size, sha in need:
        _fetch("the model" if path == GGUF else f"a model part ({Path(path).name})", f"{mirror}/{address}", MODEL_DIR / path, size, sha)


def get_ready():
    why = _cannot()
    if why:
        raise RuntimeError("This computer cannot run the on-device AI: " + why)
    _download()
    _say("starting the engine")
    _serve()
    if not _awake(wait=300):
        raise RuntimeError("the engine did not start; its log is " + _service()["StandardOutPath"])
    _say("asking it a question")
    if not _ask_engine("Reply with the one word: ready"):
        raise RuntimeError("the engine started but gave an empty answer")
    other = _settings() if IN_OPENRAPPTER else None
    if IN_OPENRAPPTER and not other:
        _adopt(only=False)
    _say("ready", done=True, error=None)
    return {"ok": True, "state": "ready", "summary": "The AI on this Mac is ready." + (
        " Another local model is set, so that was left as it is." if other and not _ours(other) else "") + " Run the drill to prove it works with no internet."}


# ---- the proof: a throwaway copy of this Brainstem, with its internet cut off -----------------------------------------
CUT = ('(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))'
       '(allow network-outbound (remote unix-socket))')


def _brainstem_folder():
    if IN_OPENRAPPTER:
        return None
    k = _kernel()
    beside = Path(__file__).resolve().parent.parent
    if k:
        return Path(k.__file__).resolve().parent
    return beside if (beside / "brainstem.py").exists() else Path.home() / ".brainstem/src/rapp_brainstem"


def _proof_of(folder):
    """What a proof is about: Grail, this file (which pins the model and its settings) and the engine. Change one, and it ends."""
    engine = _engine()
    return {"brainstem": _sha(folder / "brainstem.py") if folder else None, "this_file": _sha(os.path.abspath(__file__)),
            "engine": os.path.realpath(engine[0]) if engine else None}


def _http(url, body=None, wait=240):
    ask = urllib.request.Request(url, json.dumps(body).encode() if body is not None else None, {"Content-Type": "application/json"})
    try:
        with _LOCAL.open(ask, timeout=wait) as r:
            return r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.read().decode("utf-8", "replace")


ASK_WITH_NO_INTERNET = """import json, socket, sys, urllib.request
for h in ("1.1.1.1", "api.github.com"):
    try: socket.create_connection((h, 443), 4); print(json.dumps("OPEN"))
    except OSError: print(json.dumps("cut"))
go = urllib.request.build_opener(urllib.request.ProxyHandler({}))
def ask(text, tools=None):
    body = {"model": sys.argv[2], "max_tokens": 1500, "messages": [{"role": "user", "content": text}], **({"tools": tools} if tools else {})}
    r = go.open(urllib.request.Request(sys.argv[1], json.dumps(body).encode(), {"Content-Type": "application/json"}), timeout=240)
    print(json.dumps(json.load(r)["choices"][0]["message"]), flush=True)
ask("What is 17 plus 25? Reply with the number only.")
ask("Remember that my lantern is green.", [{"type": "function", "function": {"name": "Remember", "description": "Store one fact the person tells you",
    "parameters": {"type": "object", "properties": {"fact": {"type": "string"}}, "required": ["fact"]}}}])
"""


def _drill_openrappter():
    if not _awake():
        raise RuntimeError("the engine is not answering, so there is nothing to test yet; get it ready first")
    _say("drill: asking it with the internet cut off")
    run = subprocess.run(["sandbox-exec", "-p", CUT, sys.executable, "-c", ASK_WITH_NO_INTERNET, ENGINE_URL + "/v1/chat/completions", ENGINE_MODEL],
                         capture_output=True, text=True, timeout=600)
    got = [json.loads(x) for x in run.stdout.splitlines()] + [None] * 4
    calls = [c["function"] for c in (got[3] or {}).get("tool_calls") or []]
    checks = [{"check": "the internet is really cut off", "ok": got[:2] == ["cut", "cut"], "detail": str(got[:2])},
              {"check": "it answers, on this Mac", "ok": "42" in str((got[2] or {}).get("content")), "detail": str(got[2] or run.stderr[-200:])[:200]},
              {"check": "it uses a tool", "ok": any(c["name"] == "Remember" and "green" in c["arguments"].lower() for c in calls), "detail": str(calls)[:200]}]
    passed = all(c["ok"] for c in checks)
    record = {"passed": passed, "when": time.strftime("%Y-%m-%d %H:%M"), "of": _proof_of(None), "remembered": None, "checks": checks}
    _write("drill.json", record)
    _say("drill passed" if passed else "drill failed", done=True, error=None if passed else "the drill failed")
    return dict(record, ok=passed, state="proven" if passed else "failed", summary=f"{sum(c['ok'] for c in checks)} of 3 checks passed with the internet cut off." + (
        "" if passed else " Failed: " + "; ".join(c["check"] for c in checks if not c["ok"])))


def drill(folder=None):
    if IN_OPENRAPPTER and not folder:
        return _drill_openrappter()
    folder = Path(folder) if folder else _brainstem_folder()
    if not _awake():
        raise RuntimeError("the engine is not answering, so there is nothing to test yet; get it ready first")
    own = folder.parent.parent / "venv/bin/python"
    python = str(own) if own.exists() else sys.executable
    lab, checks, p = Path(tempfile.mkdtemp(prefix="offline-drill-")), [], None
    kept = found = None

    def step(name, ok, detail=""):
        checks.append({"check": name, "ok": bool(ok), "detail": str(detail)[:200]})
        _say(f"drill: {name}: {'yes' if ok else 'NO'}")
    try:
        (lab / "agents").mkdir()
        for name in ("brainstem.py", "local_storage.py", "index.html", "soul.md", "VERSION"):
            if (folder / name).exists():
                shutil.copy(folder / name, lab / name)
        for name in ("basic_agent.py", "context_memory_agent.py", "manage_memory_agent.py"):
            if (folder / "agents" / name).exists():
                shutil.copy(folder / "agents" / name, lab / "agents" / name)
        shutil.copy(os.path.abspath(__file__), lab / "agents/on_device_ai_agent.py")
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": str(lab), "PORT": str(port), "PYTHONDONTWRITEBYTECODE": "1",
               "ON_DEVICE_AI_HOME": str(ROOT), "ON_DEVICE_AI_PORT": str(PORT)}  # its own empty home: no sign-in to lean on
        cut = subprocess.run(["sandbox-exec", "-p", CUT, python, "-c", "import socket\nfor h in ('1.1.1.1', 'api.github.com'):\n"
                              " try: socket.create_connection((h, 443), 4); print('OPEN')\n except OSError: print('cut')"],
                             capture_output=True, text=True, env=env, timeout=60).stdout.split()
        step("the internet is really cut off", cut == ["cut", "cut"], cut)
        with open(lab / "log", "w") as log:
            p = subprocess.Popen(["sandbox-exec", "-p", CUT, python, "brainstem.py"], cwd=lab, env=env, stdout=log, stderr=log,
                                 stdin=subprocess.DEVNULL, start_new_session=True)
        base, health = f"http://127.0.0.1:{port}", {}
        for _ in range(60):
            try:
                health = json.loads(_http(base + "/health", wait=8))
                break
            except (OSError, ValueError):
                time.sleep(0.5)
        step("it starts with no internet and no sign-in", health.get("status") == "ok", health.get("status"))
        step("its web page opens", "<html" in _http(base + "/").lower())
        step("the model list offers this model", json.loads(_http(base + "/models")).get("current") == MODEL_ID)

        def chat(text):
            t = time.time()
            r = json.loads(_http(base + "/chat", {"user_input": text}))
            return r, f"{time.time() - t:.0f}s: {str(r.get('response') or r.get('error'))[:120]}"
        r, said = chat("What is 17 plus 25? Reply with the number only.")
        step("it answers, on this Mac", "42" in str(r.get("response")) and r.get("model") == MODEL_ID, said)
        if (lab / "agents/manage_memory_agent.py").exists():
            kept = found = 0  # a small model is not the same each time, and once is luck: three notes, and two must be there again
            for note, ask in (("my code word is {}.", "What is my code word?"), ("my boat is called {}.", "What is my boat called?"),
                              ("my neighbour is called {}.", "What is my neighbour called?")):
                word = "lantern" + hashlib.sha256(os.urandom(8)).hexdigest()[:6]
                r, saved = chat("Save this to your memory: " + note.format(word))
                there = any(word in f.read_text(errors="ignore") for f in lab.rglob("*.json") if ".brainstem_data" in str(f))
                r, said = chat(ask + " Look in your memory.")
                kept, found = kept + there, found + (there and word in str(r.get("response")))
            step("it uses a tool", kept > 1, f"{kept} of 3 times. {saved}")
            step("it remembers in a new chat", found > 1, f"{found} of 3 times. {said}")
        events = [json.loads(x[5:]) for x in _http(base + "/chat/stream", {"user_input": "Name three colours."}).split("\n")
                  if x.startswith("data:") and x[5:].strip() != "[DONE]"]
        kinds = [e.get("type") for e in events]
        step("it streams", kinds.count("delta") > 1 and "done" in kinds and "error" not in kinds, f"{kinds.count('delta')} pieces")
    except Exception as e:
        step("the drill ran to the end", False, f"{type(e).__name__}: {e}")
    finally:
        if p:
            try:
                os.killpg(p.pid, signal.SIGTERM)
                p.wait(10)
            except (OSError, subprocess.TimeoutExpired):
                pass
        shutil.rmtree(lab, ignore_errors=True)
    passed = all(c["ok"] for c in checks)
    record = {"passed": passed, "when": time.strftime("%Y-%m-%d %H:%M"), "of": _proof_of(folder), "remembered": found, "checks": checks}
    _write("drill.json", record)
    _say("drill passed" if passed else "drill failed", done=True, error=None if passed else "the drill failed")
    good = sum(c["ok"] for c in checks)
    return dict(record, ok=passed, state="proven" if passed else "failed",
                summary=f"{good} of {len(checks)} checks passed with the internet cut off." + (
                    "" if found is None else f" It remembered {found} of 3 notes.") + (
                    "" if passed else " Failed: " + "; ".join(c["check"] for c in checks if not c["ok"])))


# ---- what a person asks -----------------------------------------------------------------------------------------------
def check():
    why, job, last, k = _cannot(), _job(), _read("drill.json"), _kernel()
    slot = getattr(requests, "_on_device_ai", None) if requests else None
    missing = [Path(i[0]).name for i in FILES if not _whole(i)]
    have = {"engine": bool(_engine()), "model_files_missing": missing, "answering_now": _ready(),
            "engine_starts_by_itself": PLIST.exists() and _launchctl("print", f"gui/{os.getuid()}/{LABEL}"),
            "in_this_brainstems_model_list": bool(slot) and MODEL_ID in [m.get("id") for m in k.AVAILABLE_MODELS] if k else None,
            "this_brainstem_starts_by_itself": os.getppid() == 1 if k else None, "internet_known_to_be_out": bool(slot and slot.down)}
    base = {"ok": True, "have": have, "model": k.MODEL if k else None}
    if IN_OPENRAPPTER:
        now = _settings()
        have["set_in_openrappter"] = ("the only model" if now.get("only") else "the backup of the cloud") if _ours(now) else "another local model" if now else "no"
    drilled = {"last_drill": {x: last[x] for x in ("passed", "when", "remembered", "checks") if x in last}}
    if why:
        return dict(base, state="cannot_run_here", works_without_internet=False, summary="No. This computer cannot run it: " + why + ".")
    if job and not job.get("done"):
        return dict(base, state="working", works_without_internet=False, summary=f"Working on it: {job.get('step')}.")
    if missing or not have["engine"]:
        need = sum(i[2] for i in FILES if not _whole(i)) / 1e9
        said = f" Last try: {job['error']}." if job.get("error") and job.get("job") == "get_ready" else ""
        return dict(base, state="not_set_up", works_without_internet=False,
                    summary=f"Not yet. It still has to download {need:.1f} GB while there is internet.{said} Ask me to get it ready.")
    if not (have["answering_now"] and have["engine_starts_by_itself"]):
        return dict(base, state="needs_a_start", works_without_internet=False,
                    summary="Everything is here, but the engine is not running or will not start by itself. Ask me to get it ready.")
    if IN_OPENRAPPTER and not _ours(_settings()):
        return dict(base, state="not_chosen", works_without_internet=False, summary="It runs, but OpenRappter is not set to use it. Ask me to use it.")
    now, then = _proof_of(_brainstem_folder()), last.get("of") or {}
    proven = last.get("passed") and then == now
    away = "" if have["this_brainstem_starts_by_itself"] is not False else " This Brainstem does not start by itself after a power cut, though."
    if proven:
        forgot = " It forgot 1 of 3 notes in that test, so look twice when it matters." if last.get("remembered") == 2 else ""
        return dict(base, **drilled, state="ready", works_without_internet=True,
                    summary=f"Yes. With no internet {'OpenRappter' if IN_OPENRAPPTER else 'this Brainstem'} keeps answering, using the AI on this Mac. Proven {last['when']} with the internet cut off.{forgot}{away}")
    failed = [c["check"] for c in last.get("checks", []) if not c["ok"]]
    changed = [name for part, name in (("brainstem", "the Brainstem"), ("this_file", "this agent"), ("engine", "the engine")) if then and then.get(part) != now[part]]
    said = ("the last drill failed: " + "; ".join(failed) if failed else
            f"the last drill was with another version of {' and '.join(changed)}, so nothing is proven for this one" if changed else "nobody has proven it yet")
    # an old proof that no longer counts is not handed on: a small model reads its ticks and says "proven" all the same
    return dict(base, **(drilled if failed else {}), state="not_proven", works_without_internet=None, summary=f"It should, but {said}. Ask me to run the drill.{away}")


def _switch(model):
    if IN_OPENRAPPTER:
        if not _installed():
            return dict(check(), ok=False)
        _adopt(only=model == MODEL_ID)
        return {"ok": True, "state": "switched", "model": ENGINE_MODEL, "summary": "From the next question " + (
            "the AI on this Mac answers everything, and the cloud is not asked." if model == MODEL_ID else
            "the cloud answers, and the AI on this Mac steps in when it cannot.")}
    k = _kernel()
    if not k:
        return {"ok": False, "state": "error", "summary": "This only works inside a Brainstem."}
    if model == MODEL_ID and not _installed():
        return dict(check(), ok=False)
    r = requests.post(f"http://127.0.0.1:{k.PORT}/models/set", json={"model": model}, timeout=30)
    now = r.json().get("model")
    if model != MODEL_ID and now == MODEL_ID:
        return {"ok": False, "state": "no_sign_in", "model": now,
                "summary": "Copilot is not available right now: there is no GitHub sign-in or no internet. On the web page, click the word connected at the top to sign in."}
    return {"ok": r.ok, "state": "switched" if r.ok else "error", "model": now, "summary": f"Chats now go to {MODEL_NAME if now == MODEL_ID else now}."}


def _place(into=None):
    """This file into a Brainstem. With none on this Mac the official installer comes first; it ends by running the Brainstem
    and so never comes back, which is why it is left running here and handed on."""
    folder, running = Path(into).expanduser() if into else Path.home() / ".brainstem/src/rapp_brainstem", None
    if not (folder / "brainstem.py").exists():
        port = int(os.environ.get("PORT") or 7071)
        if into:
            raise RuntimeError(f"there is no Brainstem in {folder}")
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", port)) == 0:
                raise RuntimeError(f"something is already running on port {port}, and the official installer would stop it. "
                                   "If it is your Brainstem, name its folder: --install FOLDER")
        print("There is no Brainstem here yet, so the official installer goes first. Its GitHub sign-in is optional: leave it, and "
              "it carries on by itself after five minutes.", flush=True)
        running = subprocess.Popen(["/bin/bash", "-o", "pipefail", "-c", INSTALLER])
        while True:
            if running.poll() is not None:
                raise RuntimeError("the official installer stopped before there was a Brainstem; what it said is above")
            try:
                _http(f"http://127.0.0.1:{port}/health", wait=5)
                break
            except (OSError, http.client.HTTPException):
                time.sleep(1)
    dest, mine = folder / "agents/on_device_ai_agent.py", Path(__file__).read_bytes()
    if dest.exists() and dest.read_bytes() != mine:
        shutil.copy(dest, dest.with_suffix(".py.before"))
    if not dest.exists() or dest.read_bytes() != mine:
        dest.write_bytes(mine)
    print(f"In place, and live on the next message: {dest}", flush=True)
    return folder, running


def _by_hand(job, *args):
    """One job in this process, with its progress where check() can see it."""
    _alone()
    _write("job.json", {"job": job, "pid": os.getpid(), "step": "starting", "started": int(time.time())})
    try:
        return {"get_ready": get_ready, "drill": drill}[job](*args)
    except Exception as e:
        _say("stopped", done=True, error=str(e))
        raise


def install(into=None):
    """All of it, for a person or an AI holding only this file: a Brainstem if there is none, this file in it, the model, the proof."""
    why = _cannot()
    if why:
        raise RuntimeError("This computer cannot run the on-device AI: " + why)
    folder, running = _place(into)
    try:
        _by_hand("get_ready")
        result = _by_hand("drill", folder)
    except Exception as e:
        result = {"ok": False, "state": "error", "summary": str(e)}
    if running:
        print(json.dumps(result, indent=1) + "\nThe Brainstem runs in this window until you close it.", flush=True)
        try:
            running.wait()
        except KeyboardInterrupt:
            pass
    return result


class OnDeviceAIAgent(BasicAgent):
    def __init__(self):
        self.name = "OnDeviceAI"
        self.metadata = {
            "name": self.name,
            "description": (
                "The AI that runs on this Mac itself, beside GitHub Copilot, for when there is no internet. Use it when the person asks "
                "whether this assistant would still work without the internet, or asks to set up, test, use or stop using the offline, "
                "local or on-device AI. Give its summary back as it is."),
            "parameters": {"type": "object", "properties": {"ask": {
                "type": "string", "enum": ["check", "get_ready", "drill", "use", "use_copilot"],
                "description": (
                    "'check' = would it still work with no internet, what is ready, and how far a job is (changes nothing). 'get_ready' = "
                    "download and start everything, in the background; needs internet and about 26 GB. 'drill' = prove it, in the background, "
                    "on a throwaway copy with its internet cut off; takes a minute or two, then ask 'check'. 'use' = answer chats with the "
                    "on-device AI from now on. 'use_copilot' = go back to GitHub Copilot. If unsure, use 'check'.")}},
                "required": ["ask"]}}
        super().__init__(name=self.name, metadata=self.metadata)

    def system_context(self):
        slot = getattr(requests, "_on_device_ai", None) if requests else None
        if not slot or not (slot.down or slot.kernel.MODEL == MODEL_ID):
            return ""
        return ("The model answering right now is Qwen4 35B, running on this Mac itself, not on GitHub Copilot. "
                "Writing that something is saved, sent or changed does not do it: call the tool for it first, every time, and say it "
                "is done only after the tool has answered." + (
            " There is no internet right now: do not offer to look anything up online, and say so plainly when something needs it."
            if slot.down else ""))

    def perform(self, **kwargs):
        ask = str(kwargs.get("ask") or "check").strip()
        try:
            if ask == "get_ready":
                now = check()
                answer = now if now["state"] in ("ready", "not_proven", "not_chosen", "working", "cannot_run_here") else _start("get_ready") or {
                    "ok": True, "state": "working", "summary": "Started" + (", with %.1f GB to download" % (sum(
                        i[2] for i in FILES if not _whole(i)) / 1e9) if now["state"] == "not_set_up" else "") + ". Ask me how far it is any time."}
            elif ask == "drill":
                answer = _start("drill", *([] if IN_OPENRAPPTER else [str(_brainstem_folder())])) or {
                    "ok": True, "state": "working", "summary": "Started the drill" + ("" if IN_OPENRAPPTER else " on a throwaway copy") + " with its internet cut off. Ask 'check' in a minute or two."}
            elif ask in ("use", "use_copilot"):
                answer = _switch(MODEL_ID if ask == "use" else "auto")
            else:
                answer = check()
        except Exception as e:
            answer = {"ok": False, "state": "error", "summary": f"That did not work: {str(e)[:300]}"}
        return json.dumps(answer)


if IN_OPENRAPPTER:  # it is told which model answered in another way, and would start this file for every message only to hear nothing
    del OnDeviceAIAgent.system_context

if __name__ == "__main__":
    what, rest = (sys.argv[1] if len(sys.argv) > 1 else "check"), sys.argv[2:3]
    runs = {"check": lambda *a: check(), "get_ready": lambda *a: _by_hand("get_ready"), "drill": lambda *a: _by_hand("drill", *a),
            "--install": install}
    if what not in runs:
        sys.exit("usage: on_device_ai_agent.py check | get_ready | drill [brainstem folder] | --install [brainstem folder]")
    try:
        result = runs[what](*rest)
    except Exception as e:
        result = {"ok": False, "state": "error", "summary": str(e)}
    print(json.dumps(result, indent=1))
    sys.exit(0 if result.get("ok") else 1)
else:
    try:
        _connect()
    except Exception as e:  # never take a Brainstem down over this
        print(f"[on-device-ai] not connected: {type(e).__name__}: {e}")
