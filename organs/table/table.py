#!/usr/bin/env python3
"""table: brainstems that live side by side on this Mac, one per model (species) or per part of life.

  table status                      every brainstem: kind, model, port, running or not, how much it remembers
  table up [NAME ...|all]           start brainstems (each on the unchanged kernel, in its own home)
  table down [NAME ...|all]         stop them
  table ask NAME "message"          one brainstem answers
  table race "message" [NAME ...]   several answer in parallel, side by side (default: every species and clone)
  table route "message"             the router picks the brainstem (business or personal) and it answers
  table clone SPECIES NEWNAME       a new brainstem of the same model, with its own memory from now on
  table senses NAME emoji,eli5|none what else comes with every answer of one brainstem (see: openrappter estate senses)
  table voice NAME on|off           voice mode of one brainstem; without it the kernel's own setting counts

A species is a model. Brainstems with the same model are clones: each keeps its own memory beside its own copy of the
kernel, so clones live different experiences. Every home borrows the global brainstem's sign-in through a link to its
token file (never a copy) and starts with only the base and memory agents; agents are added per brainstem on purpose.
Config: ~/.openrappter/table.json (OPENRAPPTER_TABLE), created from table.default.json beside this file on first use.
"""
import ast, hashlib, json, os, re, shutil, signal, socket, subprocess, sys, threading, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent   # organs/table: souls/ and table.default.json live here
CFG_PATH = Path(os.path.expanduser(os.environ.get("OPENRAPPTER_TABLE") or
                os.path.join(os.environ.get("OPENRAPPTER_HOME") or "~/.openrappter", "table.json")))
if not CFG_PATH.exists():
    CFG_PATH.parent.mkdir(parents=True, exist_ok=True)
    CFG_PATH.write_text((ROOT / "table.default.json").read_text())
KERNEL_FILES = ("brainstem.py", "local_storage.py", "index.html", "VERSION", "CONSTITUTION.md", "requirements.txt")
SAFE_AGENTS = ("basic_agent.py", "context_memory_agent.py", "manage_memory_agent.py")


def cfg():
    c = json.loads(CFG_PATH.read_text())
    for k in ("kernel", "token", "python", "homes"):
        c[k] = Path(os.path.expanduser(c[k]))
    return c


def find(c, name):
    for b in c["brainstems"]:
        if b["name"] == name:
            return b
    sys.exit(f"table: no brainstem named {name} (see: table status)")


def home(c, b):
    return c["homes"] / b["name"]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()[:16]


def prepare(c, b):
    """Make or refresh a home: the kernel's code files (never its memory), the safe agents, the sign-in link."""
    h = home(c, b); k = h / "brainstem"; (k / "agents").mkdir(parents=True, exist_ok=True)
    for f in KERNEL_FILES:
        if (c["kernel"] / f).exists():
            shutil.copy2(c["kernel"] / f, k / f)
    if (c["kernel"] / "utils").is_dir():
        shutil.copytree(c["kernel"] / "utils", k / "utils", dirs_exist_ok=True)
    for a in SAFE_AGENTS:
        if not (k / "agents" / a).exists() and (c["kernel"] / "agents" / a).exists():
            shutil.copy2(c["kernel"] / "agents" / a, k / "agents" / a)
    link = k / ".copilot_token"
    if not link.is_symlink():
        if link.exists():
            link.unlink()
        link.symlink_to(c["token"])
    (h / "KERNEL").write_text(f"{(c['kernel'] / 'VERSION').read_text().strip()} {sha(c['kernel'] / 'brainstem.py')}\n")
    return k


def senses_there():
    """name -> (delimiter, prompt): RAR's *_sense.py files, those here and the owner's own. Read as data, never run."""
    found = {}
    for d in (ROOT.parent / "senses", CFG_PATH.parent / "senses"):
        for f in sorted(d.glob("*_sense.py")) if d.is_dir() else ():
            try:
                v = {t.id: ast.literal_eval(n.value) for n in ast.parse(f.read_text(encoding="utf-8")).body
                     if isinstance(n, ast.Assign) for t in n.targets if isinstance(t, ast.Name) and t.id in ("name", "delimiter", "system_prompt")}
                if v["delimiter"] in v["system_prompt"] and v["delimiter"] != "|||VOICE|||":
                    found[v["name"]] = (v["delimiter"], v["system_prompt"])
            except (SyntaxError, ValueError, KeyError, TypeError, OSError):
                print(f"table: {f} is not a sense, left out", file=sys.stderr)
    return found


def soul(c, b):
    """The soul file a brainstem gets. With senses it is a copy with their words after it, so the kernel stays as it is."""
    own = ROOT / b["soul"]
    there = senses_there() if b.get("senses") else {}
    words = [there[s][1] for s in b.get("senses", []) if s in there]
    if not words:
        return own
    out = home(c, b) / "soul.md"
    out.write_text(own.read_text(encoding="utf-8").rstrip() + "\n\n" + "\n\n".join(words) + "\n", encoding="utf-8")
    return out


def after_voice(b, spoken):
    """With voice mode on the kernel cuts at |||VOICE|||, so senses that came later are in what is spoken."""
    marks = [d for s, (d, _) in senses_there().items() if s in b.get("senses", [])] if spoken else []
    first = min((spoken.find(d) for d in marks if d in spoken), default=-1)
    return spoken[first:] if first >= 0 else ""


def apart(b, text):
    """Each sense of an answer on a line of its own, under its name."""
    if b.get("senses"):
        names = {d: s for s, (d, _) in senses_there().items() if s in b["senses"]}
        text, *rest = re.split("(" + "|".join(map(re.escape, names)) + ")", text) if names else [text]
        said = {}
        for mark, words in zip(rest[::2], rest[1::2]):   # one written twice: the first with words counts
            if words.strip():
                said.setdefault(names[mark], words.strip())
        text = "\n\n".join([text.strip(), *(f"[{s}] {words}" for s, words in said.items())])
    return text.strip()


def listening(port):
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


def pid_of(c, b):
    try:
        pid = int((home(c, b) / "pid").read_text())
        os.kill(pid, 0)
        return pid
    except (OSError, ValueError):
        return None


def up(c, b, quiet=False):
    if pid_of(c, b) and listening(b["port"]):
        return True
    if listening(b["port"]):
        sys.exit(f"table: port {b['port']} for {b['name']} is taken by something else")
    k = prepare(c, b)
    env = dict(os.environ, PORT=str(b["port"]), GITHUB_MODEL=b["model"], SOUL_PATH=str(soul(c, b)),
               AGENTS_PATH=str(k / "agents"))
    if isinstance(b.get("voice"), bool):   # the kernel's own switch; the kernel itself stays as it is
        env["VOICE_MODE"] = str(b["voice"]).lower()
    env.pop("GITHUB_TOKEN", None)   # the brainstem's own sign-in (the linked token file), never a token from this shell
    log = open(home(c, b) / "brainstem.log", "a")
    p = subprocess.Popen([str(c["python"]), "brainstem.py"], cwd=k, env=env, stdout=log, stderr=log,
                         start_new_session=True)
    (home(c, b) / "pid").write_text(str(p.pid))
    for _ in range(60):
        if listening(b["port"]):
            if not quiet:
                print(f"{b['name']}: up on {b['port']} ({b['model']})")
            return True
        if p.poll() is not None:
            break
        time.sleep(0.5)
    print(f"{b['name']}: did not start; see {home(c, b) / 'brainstem.log'}")
    return False


def down(c, b):
    pid = pid_of(c, b)
    if pid:
        os.killpg(pid, signal.SIGTERM)
        print(f"{b['name']}: stopped")
    (home(c, b) / "pid").unlink(missing_ok=True)


def chat(b, message, session=None):
    body = json.dumps({"user_input": message, "session_id": session or f"table-{b['name']}"}).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{b['port']}/chat", data=body, headers={"Content-Type": "application/json"})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            data = json.load(r)
        return time.time() - t0, apart(b, (data.get("response") or data.get("error") or json.dumps(data)).strip() + after_voice(b, data.get("voice_response")))
    except Exception as e:
        return time.time() - t0, f"(no answer: {e})"


def memory_size(c, b):
    d = home(c, b) / "brainstem" / ".brainstem_data"
    return sum(f.stat().st_size for f in d.rglob("*") if f.is_file()) if d.exists() else 0


def names(c, args, default):
    if not args or args == ["all"]:
        return [b for b in c["brainstems"] if default(b)] if args != ["all"] else c["brainstems"]
    return [find(c, n) for n in args]


def main(argv):
    c = cfg()
    cmd = argv[0] if argv else "status"
    rest = argv[1:]
    if cmd == "status":
        print(f"{'name':10} {'kind':9} {'model':18} {'port':5} {'state':8} memory")
        for b in c["brainstems"]:
            state = "up" if pid_of(c, b) and listening(b["port"]) else "down"
            kind = b["kind"] + (f" of {b['of']}" if b.get("of") else "")
            print(f"{b['name']:10} {kind:9} {b['model']:18} {b['port']:<5} {state:8} {memory_size(c, b)} bytes")
    elif cmd == "up":
        ok = all([up(c, b) for b in names(c, rest, lambda b: b["kind"] in ("business", "personal"))])
        return 0 if ok else 1
    elif cmd == "down":
        for b in names(c, rest, lambda b: True):
            down(c, b)
    elif cmd == "ask" and len(rest) == 2:
        b = find(c, rest[0])
        if not up(c, b, quiet=True):
            return 1
        secs, text = chat(b, rest[1])
        print(f"{b['name']} ({b['model']}, {secs:.1f}s):\n{text}")
    elif cmd == "race" and rest:
        group = names(c, rest[1:], lambda b: b["kind"] in ("species", "clone"))
        started = [b for b in group if up(c, b, quiet=True)]
        out = {}
        threads = [threading.Thread(target=lambda b=b: out.__setitem__(b["name"], chat(b, rest[0]))) for b in started]
        [t.start() for t in threads]; [t.join() for t in threads]
        for b in sorted(started, key=lambda b: out[b["name"]][0]):
            secs, text = out[b["name"]]
            print(f"--- {b['name']} ({b['model']}, {secs:.1f}s)\n{text[:1200]}\n")
    elif cmd == "route" and len(rest) == 1:
        words = rest[0].lower()
        target = next((r["to"] for r in c["routes"] if any(w in words for w in r["when"])), c["default_route"])
        b = find(c, target)
        if not up(c, b, quiet=True):
            return 1
        secs, text = chat(b, rest[0])
        print(f"routed to {b['name']} ({b['model']}, {secs:.1f}s):\n{text}")
    elif (cmd == "voice" and len(rest) == 2 and rest[1] in ("on", "off")) or (cmd == "senses" and len(rest) == 2):
        b = find(c, rest[0])
        value = rest[1] == "on" if cmd == "voice" else [s.strip() for s in rest[1].split(",") if s.strip() and rest[1] != "none"]
        if cmd == "senses":
            there = senses_there()
            for s in value:
                if s not in there:
                    sys.exit(f"table: no sense named {s} (there are: {', '.join(there)})")
        raw = json.loads(CFG_PATH.read_text())
        next(x for x in raw["brainstems"] if x["name"] == b["name"])[cmd] = value
        CFG_PATH.write_text(json.dumps(raw, indent=2) + "\n")
        print(f"{b['name']}: {'voice mode' if cmd == 'voice' else 'senses'} {rest[1]}" + (f", from its next start (table down {b['name']}, table up {b['name']})" if pid_of(c, b) else ""))
    elif cmd == "clone" and len(rest) == 2:
        src = find(c, rest[0])
        if any(b["name"] == rest[1] for b in c["brainstems"]):
            sys.exit(f"table: {rest[1]} already exists")
        used = {b["port"] for b in c["brainstems"]}
        port = next(p for p in range(7220, 7300) if p not in used and not listening(p))
        raw = json.loads(CFG_PATH.read_text())
        raw["brainstems"].append({"name": rest[1], "kind": "clone", "of": src.get("of", src["name"]), "model": src["model"],
                                  "port": port, "soul": src["soul"], **{k: src[k] for k in ("voice", "senses") if k in src}})
        CFG_PATH.write_text(json.dumps(raw, indent=2) + "\n")
        print(f"{rest[1]}: a clone of {src['name']} ({src['model']}) on {port}, with its own memory from now on")
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
