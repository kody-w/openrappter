/**
 * What an agent.py meets when OpenRappter runs it: the same names to import as in a Brainstem, and nothing of the Brainstem.
 * One start, one question, one answer. The question comes in on stdin; the answer leaves on a channel of its own, so nothing
 * that an agent (or a program it starts) prints can be taken for it.
 */
export const pythonHost = String.raw`
import sys
# Before anything else is imported: Python looks in the folder it starts in first, and a json.py there would be taken for its own.
sys.path[:] = [p for p in sys.path if p]
import os, json, hashlib, types, threading, tempfile, re, asyncio, inspect, importlib.util, time, signal
# Stopped by the person: what an agent wrote under finally is still done.
me = os.getpid() # A child that an agent forked just ends: it has no answer to give.
if os.name != "nt": signal.signal(signal.SIGTERM, lambda *_: sys.exit(143) if os.getpid() == me else os._exit(143))
answer = os.fdopen(os.dup(1), "w", encoding="utf-8")
os.dup2(2, 1)
sys.stdout = sys.stderr
ask = json.loads(sys.stdin.buffer.read().decode("utf-8"))
# What OpenRappter got for agents after a yes (estate/mend.ts). Last, so that it takes no other one's place.
if os.environ.get("OPENRAPPTER_PACKAGES"): sys.path.append(os.path.join(os.environ["OPENRAPPTER_PACKAGES"], sys.implementation.cache_tag))
root, path = ask["data"], ask["file"]
GUID = ask.get("guid")  # Set in the room of one AI: there is only this one, whatever an agent or the model asks for.

class BasicAgent:
    """The agent.py contract of the Brainstem, with OpenRappter's context (get_signal, upstream_slush) on top."""
    def __init__(self, name=None, metadata=None):
        if name is not None: self.name = name
        elif not hasattr(self, "name"): self.name = "BasicAgent"
        if metadata is not None: self.metadata = metadata
        elif not hasattr(self, "metadata"):
            self.metadata = {"name": self.name, "description": "Base agent -- override this.", "parameters": {"type": "object", "properties": {}, "required": []}}
        if getattr(self, "context", None) is None: self.context = {}
    def perform(self, **kwargs): return "Not implemented."
    def execute(self, **kwargs): return self.perform(**kwargs)
    def system_context(self): return None
    def get_signal(self, key, default=None):
        value = self.context or {}
        for part in key.split("."):
            if not isinstance(value, dict) or part not in value: return default
            value = value[part]
        return value
    def to_tool(self):
        return {"type": "function", "function": {"name": self.name, "description": self.metadata.get("description", ""),
                "parameters": self.metadata.get("parameters", {"type": "object", "properties": {}})}}

def patient(do):
    # On Windows a file cannot be replaced while somebody reads it, nor read while it is replaced: another run, or a virus scanner.
    for left in range(20, -1, -1):
        try: return do()
        except PermissionError:
            if not left: raise
            time.sleep(0.05)

class Locked:
    """One writer at a time, also between two runs."""
    def __init__(self, file):
        # In a room it is the lock that the Brainstem takes there, too.
        self.file = os.path.join(os.path.dirname(root), "locks", hashlib.sha256(os.path.normcase(os.path.abspath(file)).encode("utf-8", "replace")).hexdigest()) if GUID else file + ".lock"
    def __enter__(self):
        os.makedirs(os.path.dirname(self.file), mode=0o700, exist_ok=True)
        self.f = open(self.file, "a+b")
        if os.name == "nt":
            import msvcrt
            self.f.seek(0); msvcrt.locking(self.f.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(self.f, fcntl.LOCK_EX)
    def __exit__(self, *_):
        if os.name == "nt":
            import msvcrt
            self.f.seek(0); msvcrt.locking(self.f.fileno(), msvcrt.LK_UNLCK, 1)
        self.f.close()

class Storage:
    """The Brainstem's storage manager on this computer. Memory lies where OpenRappter's Python edition keeps it."""
    DEFAULT_MARKER_GUID = "c0p110t0-aaaa-bbbb-cccc-123456789abc"
    def __init__(self, share_name=None, **_):
        share = str(share_name or "").strip().lower()
        self.base = os.path.join(root, "shares", hashlib.sha256(share.encode()).hexdigest()) if share else root
        self.share_name, self.current_guid = share or None, GUID
        self.shared_memory_path = self.current_memory_path = "shared_memories"
        self.default_file_name = "memory.json"
    def _at(self, name=""):
        # Windows can spell a path otherwise for a moment while somebody replaces that file. What does lead out does so at every look.
        for left in range(5, -1, -1):
            try: return self._inside(name)
            except ValueError:
                if not left: raise
                time.sleep(0.02)
    def _inside(self, name):
        base = os.path.realpath(self.base)
        file = os.path.realpath(os.path.join(base, str(name)))
        if file != base and not file.startswith(base + os.sep): raise ValueError("That path leaves the storage folder")
        if not GUID: return file
        plain = os.path.abspath(os.path.join(self.base, str(name)))
        real = os.path.realpath(plain)  # A link in between can hide from the first look where this one leads.
        if real != base and not real.startswith(base + os.sep): raise ValueError("That path leaves the storage folder")
        return plain
    def _file(self, name=None):
        if name: return self._at(name)
        if GUID: return self._at(os.path.join("memory", GUID, "user_memory.json"))
        return self._at("memory_%s.json" % self.current_guid if self.current_guid else "memory.json")
    def set_memory_context(self, user_guid=None):
        if GUID: return True
        if user_guid in (None, "", self.DEFAULT_MARKER_GUID): self.current_guid = None
        elif not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._@-]{0,127}", str(user_guid)): raise ValueError("Not a usable user id")
        else:
            # Bob and bob are two people, also where file names make no difference between them.
            guid = str(user_guid)
            self.current_guid = guid if guid == guid.lower() else guid.lower() + "-" + hashlib.sha256(guid.encode()).hexdigest()[:12]
        return True
    def _write(self, file, text):
        os.makedirs(os.path.dirname(file), mode=0o700, exist_ok=True)
        fd, part = tempfile.mkstemp(dir=os.path.dirname(file), prefix=".part-")
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(text if isinstance(text, bytes) else str(text).encode("utf-8")); f.flush(); os.fsync(f.fileno())
            patient(lambda: os.replace(part, file))
        finally:
            if os.path.exists(part): os.unlink(part)
    def read_json(self, file_path=None):
        try:
            with patient(lambda: open(self._file(file_path), encoding="utf-8")) as f: return json.load(f)
        except (OSError, json.JSONDecodeError): return {}
    def write_json(self, data, file_path=None):
        file = self._file(file_path)
        with Locked(file): self._write(file, json.dumps(data, indent=2, default=str))
        return True
    def update_json(self, update_fn, file_path=None):
        file = self._file(file_path)
        with Locked(file):
            now = {}
            if os.path.exists(file):
                with patient(lambda: open(file, encoding="utf-8")) as f: now = json.load(f)  # A broken file is told, never written over.
            new = update_fn(now)
            self._write(file, json.dumps(new, indent=2, default=str))
            return new
    def read_file(self, file_path):
        try:
            with open(self._at(file_path), encoding="utf-8") as f: return f.read()
        except FileNotFoundError: return None
    def write_file(self, file_path, content):
        file = self._at(file_path)
        with Locked(file): self._write(file, content)
        return True
    def list_files(self, directory=""):
        at = self._at(directory)
        return sorted(n for n in os.listdir(at) if not n.endswith(".lock")) if os.path.isdir(at) else []
    def delete_file(self, file_path):
        file = self._at(file_path)
        if not os.path.isfile(file): return False
        os.remove(file)
        return True
    def file_exists(self, file_path):
        try: return os.path.exists(self._at(file_path))
        except ValueError: return False
    def ensure_directory_exists(self, directory="", *_, **__):
        os.makedirs(self._at(directory), mode=0o700, exist_ok=True)
        return True

def shim(name, **has):
    module = types.ModuleType(name)
    module.__path__ = []
    module.__dict__.update(has)
    sys.modules[name] = module
    parent, _, child = name.rpartition(".")
    if parent: setattr(sys.modules[parent], child, module)
for name in ("agents", "openrappter", "openrappter.agents", "utils"): shim(name)
for name in ("basic_agent", "agents.basic_agent", "openrappter.agents.basic_agent"): shim(name, BasicAgent=BasicAgent)
shim("utils.azure_file_storage", AzureFileStorageManager=Storage)
shim("utils.dynamics_storage", DynamicsStorageManager=Storage)
shim("utils.storage_factory", get_storage_manager=lambda *_, **__: Storage())

class Own:
    """The owner's other files beside the agent. They come last: none of them stands in for a module or a package."""
    def find_spec(self, name, path=None, target=None):
        at = ask.get("own", {}).get(name)
        return importlib.util.spec_from_loader(name, self, origin=at["file"]) if at else None
    def create_module(self, spec): return None
    def exec_module(self, module):
        at = ask["own"][module.__name__]
        with open(at["file"], "rb") as f: source = f.read()
        if hashlib.sha256(source).hexdigest() != at["sha256"]: raise RuntimeError("%s changed while it was read. Ask again." % at["file"])
        module.__file__ = at["file"]
        exec(compile(source, at["file"], "exec"), module.__dict__)
sys.meta_path.append(Own())

def load():
    with open(path, "rb") as f: source = f.read()
    # What was looked at is what runs: never other bytes, never an old compiled copy.
    if hashlib.sha256(source).hexdigest() != ask["sha256"]: raise RuntimeError("The file changed while it was read. Ask again.")
    name = os.path.basename(path)[:-3]
    module = types.ModuleType(name)
    module.__file__ = path
    sys.modules[name] = module
    exec(compile(source, path, "exec"), module.__dict__)
    found, twice = {}, set()
    for key, kind in list(vars(module).items()):
        if not (isinstance(kind, type) and kind.__module__ == name and callable(getattr(kind, "perform", None))): continue
        if key.startswith("_") or key == "BasicAgent" or inspect.isabstract(kind): continue
        agent = kind()
        called = str(getattr(agent, "name", key))
        if called in found and type(found[called]) is not kind: twice.add(called)
        found[called] = agent
    for called in twice: del found[called]
    return found, sorted(twice)

def plain(value):
    if inspect.isawaitable(value):
        async def wait(): return await value
        value = asyncio.run(wait())
    if value is None or isinstance(value, str): return value
    return json.dumps(value, ensure_ascii=False, default=str)

def remember(content="", memory_type="fact", **_):
    # What the Brainstem's own memory agent does, in the same shape.
    if not str(content).strip(): return "Error: No content provided for memory storage."
    import uuid, datetime
    now = datetime.datetime.now()
    def add(kept):
        if not isinstance(kept, dict): raise ValueError("The memory is no JSON object, so it is left as it is.")
        return {**kept, str(uuid.uuid4()): {"conversation_id": GUID, "session_id": "current", "message": str(content), "mood": "neutral", "theme": str(memory_type), "importance": 3, "tags": [],
                                            "date": now.strftime("%Y-%m-%d"), "time": now.strftime("%H:%M:%S")}}
    Storage().update_json(add)
    return 'Successfully stored %s memory: "%s"' % (memory_type, content)

try:
    found, twice = load() if ask["op"] != "remember" else ({}, [])
    if ask["op"] == "remember": out = {"result": remember(**ask["args"])}
    elif ask["op"] == "describe":
        out = {"twice": twice, "agents": [{"name": name, "metadata": getattr(a, "metadata", None),
               "tells": callable(getattr(type(a), "system_context", None)) and type(a).system_context is not BasicAgent.system_context}
               for name, a in found.items()]}
    else:
        agent = found.get(ask["name"])
        if agent is None: raise RuntimeError("%s is not in this file any more." % ask["name"])
        if ask["op"] == "context": out = {"result": plain(agent.system_context())}
        else:
            agent.context = ask.get("context") or {}
            args = ask["args"]
            if GUID and ("user_guid" in args or "user_guid" in ((agent.metadata.get("parameters") or {}).get("properties") or {})): args["user_guid"] = GUID  # The host says it, not the model.
            out = {"result": plain(agent.perform(**args))}
except ModuleNotFoundError as e:
    out = {"error": "it needs the Python package %s, which is not installed for %s" % (e.name, sys.executable)}
except BaseException as e:
    import traceback
    traceback.print_exc()
    # In its own words, as a Brainstem tells it. Those of a missing key are only its name, and say nothing alone.
    out = {"error": "%s: %s" % (type(e).__name__, e) if str(e) and (ask["op"] != "perform" or isinstance(e, LookupError)) else str(e) or type(e).__name__}
answer.write(json.dumps(out, default=str))
answer.flush()
os._exit(0)
`;
