"""WorkItOut: a figure is worked out, code is tried, by a small program that runs here on copies.

An AI that adds up a column in its head is wrong now and then, and one that only reads code can't say that it works. The
program sees copies of the files the person gave, in a folder made for this one run and thrown away after it. It has no
internet, starts no other program, and can neither read nor write anything else (macOS sandbox-exec). A file that was mended
is put under the answer; it takes the place of the person's own only when they say yes in the window (src/filing.rs).

The sandbox is that of `packs/agents/sandbox_agent.py` (OpenRappter 3), drawn tighter. Standard library only.
"""
import csv
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run alone
    from basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/work_it_out_agent",
    "version": "1.0.0",
    "display_name": "Work It Out",
    "description": "Works out exact figures and runs the tests of code, on copies of your files.",
    "author": "OpenRappter",
    "tags": ["files"],
    "category": "productivity",
}

CPU, WALL, LARGEST, ALL, TELL = 20, 40, 40 << 20, 200 << 20, 7000
FENCE = "/usr/bin/sandbox-exec"
PY = os.path.realpath(getattr(sys, "_base_executable", None) or sys.executable)
OF_PY = os.path.realpath(sys.base_prefix)
# What a Python needs to start: the system's own libraries and those it was built with. Nothing of the person's lies there.
MAY_READ = ("/System", "/usr/lib", "/usr/share", "/Library/Apple/System", "/private/var/db/timezone", "/private/var/db/dyld", "/dev",
            "/opt/homebrew/opt", "/opt/homebrew/Cellar", "/usr/local/opt", "/usr/local/Cellar")

BEGIN = r'''
import resource, sys
for r, v in ((resource.RLIMIT_CPU, %d), (resource.RLIMIT_FSIZE, %d), (resource.RLIMIT_NOFILE, 128), (resource.RLIMIT_CORE, 0)):
    try: resource.setrlimit(r, (v, v))
    except Exception: pass
sys.argv = ["program.py"]; sys.path.insert(0, ".")
exec(compile(sys.stdin.read(), "program.py", "exec"), {"__name__": "__main__"})
''' % (CPU, LARGEST)

# Runs tests as pytest does: with pytest itself where this Python has it, else plain ones by the same rules.
TESTS = r'''
import ast, glob, importlib.util, inspect, io, contextlib, os, pathlib, re, sys, tempfile, traceback, types, unittest
for d in sorted({os.path.dirname(f) or "." for f in glob.glob("**/*.py", recursive=True)}): sys.path.insert(0, os.path.abspath(d))
try:
    import pytest
    print("Run with pytest", pytest.__version__)
except ImportError: pytest = None
if pytest:
    try: code = pytest.main(["-q", "-rA", "--color=no", "-p", "no:cacheprovider", "--tb=short"])
    except SystemExit as e: code = e.code
    print("RESULT:", "ALL PASSED" if code == 0 else "NO TESTS FOUND" if code == 5 else "FAILED"); sys.exit(int(code or 0))
print("Run with my own small test runner (pytest is not in this Python): test functions and classes, assert, raises, approx, parametrize, fixtures.")
class Skip(Exception): pass
class Raises:
    def __init__(s, kind, match=None): s.kind, s.match, s.value = kind, match, None
    def __enter__(s): return s
    def __exit__(s, k, v, t):
        if k is None: raise AssertionError("did not raise %s" % getattr(s.kind, "__name__", s.kind))
        s.value = v; import re
        if not issubclass(k, s.kind): return False
        if s.match and not re.search(s.match, str(v)): raise AssertionError("%r does not match %r" % (str(v), s.match))
        return True
class Approx:
    def __init__(s, want, rel=1e-6, abs=1e-12): s.want, s.rel, s.abs = want, rel or 1e-6, abs or 1e-12
    def __eq__(s, got):
        one = lambda g, w: g == w or (isinstance(w, (int, float)) and isinstance(g, (int, float)) and __builtins_abs(g - w) <= max(s.rel * __builtins_abs(w), s.abs))
        if isinstance(s.want, dict): return set(got) == set(s.want) and all(one(got[k], s.want[k]) for k in got)
        if isinstance(s.want, (list, tuple)): return len(got) == len(s.want) and all(map(one, got, s.want))
        return one(got, s.want)
    def __repr__(s): return "about %r" % (s.want,)
__builtins_abs = abs
def raises(kind, *a, match=None, **k):
    if a:
        with Raises(kind) as r: a[0](*a[1:], **k)
        return r
    return Raises(kind, match)
class Mark:
    def __getattr__(s, n):
        def make(*a, **k):
            def put(f):
                f.__dict__.setdefault("_marks", []).append((n, a, k)); return f
            if len(a) == 1 and callable(a[0]) and not k: f, a = a[0], (); return put(f)
            return put
        return make
def fixture(f=None, **k):
    def put(g): g._fixture = True; return g
    return put(f) if callable(f) else put
def skip(why="", **k): raise Skip(why)
def fail(why="", **k): raise AssertionError(why)
fake = types.ModuleType("pytest"); fake.__dict__.update(raises=raises, approx=Approx, mark=Mark(), fixture=fixture, skip=skip, fail=fail, param=lambda *a, **k: a if len(a) > 1 else a[0])
sys.modules["pytest"] = fake
class Patch:
    def __init__(s): s.old = []
    def setattr(s, o, n, v=None):
        if isinstance(o, str): m, _, a = o.rpartition("."); o, n, v = importlib.import_module(m), a, n
        s.old.append((setattr, o, n, getattr(o, n))); setattr(o, n, v)
    def setenv(s, n, v): s.old.append((lambda e, k, w: e.pop(k, None) if w is None else e.__setitem__(k, w), os.environ, n, os.environ.get(n))); os.environ[n] = v
    def setitem(s, d, k, v): s.old.append((lambda e, k, w: e.pop(k, None) if w is None else e.__setitem__(k, w), d, k, d.get(k))); d[k] = v
    def undo(s):
        for f, *a in reversed(s.old): f(*a)
def why(e):
    out, t = [], e.__traceback__
    while t:
        if "program.py" not in t.tb_frame.f_code.co_filename: out.append(t)
        t = t.tb_next
    lines = ["    %s:%d in %s: %s" % (os.path.relpath(x.tb_frame.f_code.co_filename), x.tb_lineno, x.tb_frame.f_code.co_name, (traceback.linecache.getline(x.tb_frame.f_code.co_filename, x.tb_lineno) or "").strip()) for x in out[-6:]]
    said = "%s: %s" % (type(e).__name__, e)
    if isinstance(e, AssertionError) and out:
        try:
            x = out[-1]; src = open(x.tb_frame.f_code.co_filename, encoding="utf-8").read()
            for n in ast.walk(ast.parse(src)):
                if isinstance(n, ast.Assert) and n.lineno == x.tb_lineno and isinstance(n.test, ast.Compare):
                    val = lambda m: repr(eval(compile(ast.Expression(m), "x", "eval"), x.tb_frame.f_globals, x.tb_frame.f_locals))[:300]
                    said += "\n    left side: %s, right side: %s" % (val(n.test.left), val(n.test.comparators[-1]))
        except Exception: pass
    return "\n".join(lines + ["    " + said])
good, bad, passed_by = [], [], []
def give(name, have, close):
    if name in ("tmp_path", "tmpdir"): return pathlib.Path(tempfile.mkdtemp(dir=os.getcwd()))
    if name == "monkeypatch": p = Patch(); close.append(p.undo); return p
    if name == "capsys":
        return types.SimpleNamespace(readouterr=lambda: types.SimpleNamespace(out=(sys.stdout.getvalue(), sys.stdout.seek(0), sys.stdout.truncate())[0], err=""))
    if name not in have: raise LookupError("I don't know the fixture %r: this needs pytest itself" % name)
    f = have[name]; v = f(**{p: give(p, have, close) for p in inspect.signature(f).parameters})
    if inspect.isgenerator(v): g = v; v = next(g); close.append(lambda: next(g, None))
    return v
def run(name, f, have):
    sets = [{}]
    for n, a, k in getattr(f, "_marks", []):
        if n == "skip" or (n == "skipif" and a and a[0]): passed_by.append(name); return
        if n == "parametrize":
            names = [x.strip() for x in a[0].split(",")] if isinstance(a[0], str) else list(a[0])
            sets = [dict(s, **dict(zip(names, v if len(names) > 1 else [v]))) for s in sets for v in a[1]]
    for s in sets:
        called, close, out = name + ("[%s]" % "-".join(map(str, s.values())) if s else ""), [], io.StringIO()
        try:
            with contextlib.redirect_stdout(out):
                try: f(**{p: s[p] if p in s else give(p, have, close) for p in inspect.signature(f).parameters})
                finally:
                    for c in reversed(close): c()
            good.append(called)
        except Skip: passed_by.append(called)
        except BaseException as e: bad.append((called, why(e) + ("\n    it printed: " + out.getvalue()[-400:] if out.getvalue() else "")))
have = {}
for at in sorted(glob.glob("**/*.py", recursive=True), key=lambda p: (os.path.basename(p) != "conftest.py", p)):
    base = os.path.basename(at)
    if not (base == "conftest.py" or base.startswith("test_") or base.endswith("_test.py") or base == "tests.py"): continue
    if re.search(r" before( \(\d+\))?\.py$", at): continue   # as it was before a mended one took its place
    try:
        spec = importlib.util.spec_from_file_location(at[:-3].replace(os.sep, "."), at); m = importlib.util.module_from_spec(spec); sys.modules[spec.name] = m; spec.loader.exec_module(m)
    except BaseException as e: bad.append((at, why(e))); continue
    mine = dict(have, **{n: f for n, f in vars(m).items() if getattr(f, "_fixture", False)})
    if base == "conftest.py": have = mine; continue
    for n, o in list(vars(m).items()):
        if inspect.isclass(o) and issubclass(o, unittest.TestCase) and o is not unittest.TestCase:
            r = unittest.TestResult(); s = unittest.defaultTestLoader.loadTestsFromTestCase(o); names = [t.id().split(".")[-1] for t in s]; s.run(r)
            wrong = {t.id().split(".")[-1]: w for t, w in r.failures + r.errors}; left = {t.id().split(".")[-1] for t, _ in r.skipped}
            for t in names: (bad.append(("%s::%s::%s" % (at, n, t), wrong[t][-900:])) if t in wrong else passed_by.append(t) if t in left else good.append("%s::%s::%s" % (at, n, t)))
        elif inspect.isclass(o) and n.startswith("Test"):
            for k in [k for k in dir(o) if k.startswith("test")]:
                try: it = o(); getattr(it, "setup_method", lambda *a: None)(*([None] if "setup_method" in dir(it) and inspect.signature(it.setup_method).parameters else []))
                except BaseException as e: bad.append(("%s::%s::%s" % (at, n, k), why(e))); continue
                run("%s::%s::%s" % (at, n, k), getattr(it, k), mine)
        elif inspect.isfunction(o) and n.startswith("test") and not getattr(o, "_fixture", False): run("%s::%s" % (at, n), o, mine)
for n in good: print("PASSED", n)
for n in passed_by: print("SKIPPED", n)
for n, w in bad: print("FAILED", n + "\n" + w)
print("%d passed, %d failed, %d skipped" % (len(good), len(bad), len(passed_by)))
print("RESULT:", "FAILED" if bad else "ALL PASSED" if good else "NO TESTS FOUND"); sys.stdout.flush(); os._exit(1 if bad else 0 if good else 5)
'''


def fence(where):
    q = json.dumps
    reads = " ".join("(subpath %s)" % q(p) for p in (where, OF_PY) + MAY_READ)
    return """(version 1)
(allow default)
(deny network*)
(deny appleevent-send)
(deny mach-lookup)
(deny signal (target others))
(deny process-exec*)
(allow process-exec* (literal %s) (subpath %s))
(deny file-write*)
(allow file-write* (subpath %s) (literal "/dev/null"))
(deny file-read*)
(allow file-read-metadata)
(allow file-read* %s (literal %s) (literal "/"))
""" % (q(PY), q(OF_PY), q(where), reads, q(PY))


def can():
    return sys.platform == "darwin" and os.path.exists(FENCE)


def run(program, where):
    """What it printed, what went wrong, and how it ended (0 is well)."""
    env = {"PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8", "HOME": where, "TMPDIR": where, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONHASHSEED": "0", "PYTHONNOUSERSITE": "1", "PYTHONIOENCODING": "utf-8"}
    try:
        r = subprocess.run([FENCE, "-p", fence(where), PY, "-s", "-B", "-c", BEGIN], input=program.encode("utf-8"), capture_output=True, timeout=WALL, cwd=where, env=env)
        return r.stdout.decode("utf-8", "replace"), r.stderr.decode("utf-8", "replace"), r.returncode
    except subprocess.TimeoutExpired as e:
        return (e.stdout or b"").decode("utf-8", "replace"), "It took longer than %d seconds, so I stopped it." % WALL, -1


def _json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def given():
    """The files and the folders the person handed to this raptr, newest first."""
    at = os.getcwd()
    card = _json(os.path.join(at, "raptr.json")) or {}
    who = str(card.get("by") or "") if card.get("play") else os.path.basename(at)
    mine = [g for g in reversed(_json(os.path.join(os.path.dirname(os.path.dirname(at)), "given.json")) or []) if isinstance(g, dict) and g.get("to") == who]
    once = lambda v: list(dict.fromkeys(v))
    return once(p for p in (str(g.get("path") or "") for g in mine) if os.path.isfile(p)), once(p for p in (str(g.get("folder") or "") for g in mine) if os.path.isdir(p))


def filled():
    return os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.expanduser("~/.openrappter"), "given", "filled")


def lay_out(names, where):
    """Copies of the files that were named, a folder's with the folder's own order. {where it lies there: whose copy it is}"""
    files, folders = given()
    made = filled()
    files += [os.path.join(made, n) for n in (os.listdir(made) if os.path.isdir(made) else []) if os.path.join(made, n) not in files]
    out, room, missing = {}, 0, []
    plain = lambda n: str(n).strip().replace("\\", "/").rstrip("/").lower()
    for n in names:
        want, some = plain(n), []
        d = next((d for d in folders if os.path.basename(d).lower() == os.path.basename(want)), None) if want else None
        if d:
            some = [(p, os.path.relpath(p, d)) for p in files if p.startswith(d + os.sep)]
        else:
            m = re.fullmatch(r"(.*) \((\d+)\)", want)
            same = [p for p in files if plain(p) == want or plain(p).endswith("/" + want)] or ([p for p in files if os.path.basename(p).lower() == m.group(1)][int(m.group(2)) - 1:] if m else [])
            for p in same[:1]:
                base = next((d for d in folders if p.startswith(d + os.sep)), None)
                some = [(p, os.path.relpath(p, base) if base and "/" in want else os.path.basename(p))]
        if not some:
            missing.append(str(n))
        for p, to in some:
            size = os.path.getsize(p)
            if to in out or size > LARGEST or room + size > ALL:
                continue
            room += size
            at = os.path.join(where, to)
            os.makedirs(os.path.dirname(at), exist_ok=True)
            shutil.copyfile(p, at)
            out[to] = p
    return out, missing


def tables(where, laid):
    """An Excel file is hard to read for a small program: its sheets lie beside it as plain tables."""
    said = []
    for to in [t for t in laid if t.lower().endswith(".xlsx")]:
        try:
            here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "read_file_agent.py")
            spec = importlib.util.spec_from_file_location("work_it_out_reader", here)
            r = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(r)
            with zipfile.ZipFile(os.path.join(where, to)) as z:
                sheets = rows(r, z)
        except Exception:  # noqa: BLE001 a table I can't read is left as it is
            continue
        for name, lines in sheets:
            f = "%s - %s.csv" % (to[:-5], re.sub(r'[/\\:*?"<>|]', "-", name))
            with open(os.path.join(where, f), "w", encoding="utf-8", newline="") as h:
                csv.writer(h).writerows(lines)
            said.append(f)
    return said


def rows(r, z):
    """Each sheet with its rows, as ReadFile reads them ("B2: 5 (=A1+1)"), each cell in its own column again."""
    out = []
    for l in r.excel(z).split("\n"):
        if l.startswith("[sheet ") and l.endswith("]"):
            out.append((l[7:-1], []))
            continue
        cells = {}
        for c in l.split("  |  "):
            m = re.fullmatch(r"([A-Z]{1,3})(\d+): (.*?)(?: ?\(=.*\))?", c)
            if m and out:
                n = 0
                for x in m.group(1):
                    n = n * 26 + ord(x) - 64
                cells[n] = m.group(3)
        if cells and max(cells) < 2000:
            out[-1][1].append([cells.get(i, "") for i in range(1, max(cells) + 1)])
    return out


def keep(data, name):
    os.makedirs(filled(), mode=0o700, exist_ok=True)
    stem, end = os.path.splitext(re.sub(r"[^\w .()\-]", "-", os.path.basename(name)).strip(". ") or "result.txt")
    n = 1
    while True:
        f = stem + (" %d" % n if n > 1 else "") + end
        try:
            fd = os.open(os.path.join(filled(), f), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            n += 1
            continue
        with os.fdopen(fd, "wb") as h:
            h.write(data)
        return f


def program():
    # Only OpenRappter's own program, named by itself. Never whatever else shares the name.
    p = os.environ.get("OPENRAPPTER_BIN")
    if p and os.path.isfile(p):
        return p
    try:
        with open(os.path.join(os.environ.get("OPENRAPPTER_HOME") or os.path.expanduser("~/.openrappter"), "program"), encoding="utf-8") as f:
            p = f.read().strip()
    except OSError:
        return None
    return p if os.path.isfile(p) else None

def let_me(p, *names):
    """The window asks the person with one button whether this may be read (src/let_read.rs). None: nobody can be asked."""
    if not p or not all(names):
        return None
    try:
        r = subprocess.run([p, "--let-read", json.dumps(names)], capture_output=True, timeout=30, stdin=subprocess.DEVNULL)
        v = json.loads(r.stdout.decode("utf-8", "replace") or "{}")
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return None
    return json.dumps({"status": "waiting", "asked for": list(names), "note": v["note"]}, ensure_ascii=False) if v.get("asked") else None


class WorkItOutAgent(BasicAgent):
    def __init__(self):
        self.name = "WorkItOut"
        self.metadata = {
            "name": self.name,
            "description": (
                "Run a small Python program here, on copies of the person's files: for exact figures (sums, averages, counts, dates, comparing "
                "lists or tables, more than a few numbers; never add those up in your head), and to run the tests of code and try a mend. "
                "It has no internet and sees nothing but those copies. For code: first `tests` as it is and say what failed; then `tests` with "
                "`changes`, until it says ALL PASSED; then once more with `give`. Only `give` puts a question in the window: without it, don't say that something is ready to be put in place. They only want to know why a test fails, or said not to change anything? Then no `give`: name each failing test, say why, and offer the mend. pytest itself may be missing here, so write new tests that need no `import pytest`. Say that something works only when this said so, with what it printed."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "program": {"type": "string", "description": "Python, only what comes with Python itself. It prints what you want to know. The files lie in its working folder; of an Excel file each sheet lies there too, as `Name - Sheet.csv`."},
                    "files": {"type": "array", "items": {"type": "string"}, "description": "Files the person gave you, by name as ReadFile shows them, or the name of a folder they gave, for all in it. One you found but were not given: its place from their home folder, like proj; the window then asks them with one button."},
                    "tests": {"type": "boolean", "description": "Run the Python tests in those files (test_*.py) in place of a program."},
                    "changes": {"type": "object", "description": "Files that are different in this run, for a mend: {name: its whole new text}. Theirs stay as they are."},
                    "red": {"type": "boolean", "description": "True only when the person wants a new test that must fail first: then `give` also hands over files whose tests do not pass."},
                    "give": {"type": "array", "items": {"type": "string"}, "description": "Files to give the person: names from `changes`, or ones the program wrote. They stand under your answer; for a changed one the window asks whether it shall take the place of theirs."},
                },
                "required": [],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        say = lambda **k: json.dumps(k, ensure_ascii=False)
        if not can():
            return say(status="error", message="So far I can run programs only on a Mac, where they can be kept away from everything else. Nothing ran. Say so, and don't claim a result.")
        some = lambda k: [str(x) for x in (kwargs.get(k) if isinstance(kwargs.get(k), list) else [kwargs.get(k)] if isinstance(kwargs.get(k), str) else []) if str(x).strip()]
        tests, code = kwargs.get("tests") in (True, "true", "True", 1), str(kwargs.get("program") or "")
        if not tests and not code.strip():
            return say(status="error", message="Say the program, or `tests`: true with the files.")
        changes = kwargs.get("changes")
        if isinstance(changes, str):
            try:
                changes = json.loads(changes)
            except ValueError:
                changes = None
        changes = {str(k): str(v) for k, v in changes.items()} if isinstance(changes, dict) else {}
        where = os.path.realpath(tempfile.mkdtemp(prefix="work-"))
        try:
            laid, missing = lay_out(some("files"), where)
            asks = let_me(program(), *missing) if missing else None
            if asks:
                return asks
            if missing:
                return say(status="error", message="Nothing ran. Not among the files the person gave you: %s. Use the name as ReadFile shows it, or ask them to drop it on the window." % ", ".join(missing))
            if tests and not laid and not changes:
                return say(status="error", message="Nothing ran: say in `files` which files, or the folder, the tests lie in.")
            beside, whose = tables(where, laid), {}
            for n, text in changes.items():
                to = next((t for t in laid if t.lower() == n.replace("\\", "/").lower().lstrip("./")), None) or next((t for t in laid if os.path.basename(t).lower() == os.path.basename(n).lower()), None) or n
                at = os.path.realpath(os.path.join(where, to))
                if not at.startswith(where + os.sep):
                    return say(status="error", message="%s leads out of the folder." % n)
                os.makedirs(os.path.dirname(at), exist_ok=True)
                with open(at, "w", encoding="utf-8", newline="") as f:
                    f.write(text)
                whose[to] = laid.get(to)
            out, wrong, end = run(TESTS if tests else code, where)
            told = {"status": "success", "ran": "the tests" if tests else "the program", "on": "copies" + (", with your changes" if changes else ", as they are") if laid or changes else "no files",
                    "printed": out if len(out) <= TELL else out[:TELL // 3] + "\n[... %d characters left out ...]\n" % (len(out) - TELL) + out[-(TELL - TELL // 3):]}
            if wrong.strip():
                told["went wrong"] = wrong[-2500:].replace(where, "")
            if beside:
                told["sheets lay there as"] = beside
            if not out.strip() and not wrong.strip():
                told["note"] = "It printed nothing. Print what you want to know."
            if end != 0 and not tests:
                told["note"] = "The program stopped with a fault, so there is no result yet. Mend it and run it again."
            wanted = some("give")
            red = tests and end != 0 and kwargs.get("red") in (True, "true", "True", 1)
            if wanted and (end == 0 or red):
                self.give(wanted, where, whose, told)
                if red:
                    told["note"] = "Given although tests fail, as the person wanted a test that fails first. Say which fail."
            elif wanted:
                told["not given"] = "It did not end well, so nothing was given to the person, and no question stands in the window. If they want a test that fails first, call this again with `red`."
            elif tests and end == 0 and changes:
                told["next"] = "All passed with your changes, on copies. The person's own files are still as they were: call this again with the same `changes` and `give`."
            return say(**told)
        finally:
            shutil.rmtree(where, ignore_errors=True)

    def give(self, wanted, where, whose, told):
        made, swap = [], []
        for n in wanted[:20]:
            to = next((t for t in whose if t.lower() == n.lower() or os.path.basename(t).lower() == os.path.basename(n).lower()), n)
            at = os.path.realpath(os.path.join(where, to))
            if not at.startswith(where + os.sep) or not os.path.isfile(at) or os.path.getsize(at) > LARGEST:
                told.setdefault("not there", []).append(n)
                continue
            with open(at, "rb") as f:
                f_ = keep(f.read(), to)
            made.append(f_)
            if whose.get(to):
                swap.append({"made": f_, "file": whose[to]})
        if made:
            told["made"] = made
        if swap and program():
            try:
                r = subprocess.run([program(), "--file-away", "-"], input=json.dumps({"swap": swap}).encode("utf-8"), capture_output=True, timeout=30)
                told["window"] = json.loads(r.stdout.decode("utf-8", "replace") or "{}")
                told["their old files"] = "are kept by you after their yes, not in their folder: nothing extra lies there, and Put back brings them back"
            except (OSError, subprocess.TimeoutExpired, ValueError):
                pass
