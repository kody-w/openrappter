"""What an ability file can get at beyond plain work: the packages it brings in, the names that run, write, read or remove
things, the addresses in it. grow.rs asks this about the old file and the mended one; the mended one may not reach
further. It only reads the words of the file (standard input) and never runs them. It does not prove a file harmless:
the sandbox and the second reader come after it."""
import ast, json, re, sys

PLAIN = set("json re math datetime time collections itertools functools typing string textwrap statistics decimal fractions uuid "
            "hashlib base64 random html unicodedata calendar zoneinfo logging traceback enum dataclasses copy operator agents basic_agent __future__".split())
RISKY = set("eval exec compile __import__ system popen remove unlink rmtree rmdir rename renames replace move copyfile copytree kill killpg fork "
            "spawn posix_spawn setattr delattr globals locals vars breakpoint chmod chown symlink link truncate environ putenv getenv "
            "write_text write_bytes read_text read_bytes startfile mkfifo connect urlopen request".split())
HOST = re.compile(r"^(?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|ai|app|co|me|xyz|info|sh|cloud|us|uk|de|gov|edu)(?::\d+)?(?:/.*)?$", re.I)


def reach(source):
    found = set()

    def name(n):
        if n in RISKY or re.match(r"(exec|spawn)[vl]p?e?$", n) or (n.startswith("__") and n not in ("__init__", "__file__", "__name__", "__manifest__")):
            found.add("use " + n)
    tree = ast.parse(source)
    for n in ast.walk(tree):   # "a".replace("b", "c") is plain work; os.replace(a, b) is not
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr == "replace" and not (isinstance(n.func.value, ast.Name) and n.func.value.id in ("os", "shutil")):
            n.func._plain = True
    for n in ast.walk(tree):
        if isinstance(n, ast.Import):
            found |= {"import " + x.name for x in n.names if x.name.split(".")[0] not in PLAIN}
        elif isinstance(n, ast.ImportFrom):
            if (n.module or "").split(".")[0] not in PLAIN or n.level:
                found |= {"import %s.%s" % (n.module or "", x.name) for x in n.names}
        elif isinstance(n, ast.Name):
            name(n.id)
        elif isinstance(n, ast.Attribute):
            if not getattr(n, "_plain", False):
                name(n.attr)
        elif isinstance(n, ast.Constant) and isinstance(n.value, str):
            if n.value in RISKY or re.fullmatch(r"__\w+__", n.value):
                name(n.value)
            for w in n.value.split():
                if "://" in w and re.match(r"[\w-]", w.split("://")[1]):
                    found.add("go to " + w.split("/")[2].split("?")[0])
                elif HOST.match(w):
                    found.add("go to " + w.split("/")[0])
        if isinstance(n, ast.Call) and (getattr(n.func, "id", "") == "open" or getattr(n.func, "attr", "") == "open"):
            spot = 1 if isinstance(n.func, ast.Name) else 0
            mode = list(n.args[spot:spot + 1]) + [k.value for k in n.keywords if k.arg == "mode"]
            sure = all(isinstance(m, ast.Constant) and not set(str(m.value)) & set("wax+") for m in mode)
            found.add("read files" if sure else "write files")
    return sorted(found)


if __name__ == "__main__":
    try:
        print(json.dumps({"reach": reach(sys.stdin.buffer.read().decode("utf-8"))}))
    except Exception as e:
        print(json.dumps({"why": "%s: %s" % (type(e).__name__, e)}))
