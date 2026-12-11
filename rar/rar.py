#!/usr/bin/env python3
"""OpenRappter's local RAR: the digests OpenRappter can take in, each one Brainstem controller (see CONTROLLERS.md).

    python3 rar/rar.py list               what is here, and what is installed
    python3 rar/rar.py check <name>       run a digest's tests where it sits
    python3 rar/rar.py install <name>     tests first; then ~/.openrappter/controllers/<name>/, with its proof
    python3 rar/rar.py uninstall <name>   stops it, then deletes that folder: the product is disconnected

Nothing here changes OpenRappter. The controller shelf finds an installed digest by its folder; deleting the folder
is the whole uninstall. Standard library only.
"""
import ast
import datetime
import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DIGESTS = os.path.join(HERE, "digests")


def home():
    return os.environ.get("OPENRAPPTER_HOME") or os.path.join(os.path.expanduser("~"), ".openrappter")


def controllers():
    return os.path.join(home(), "controllers")


def manifest(name):
    src = os.path.join(DIGESTS, name, name + "_agent.py")
    for node in ast.walk(ast.parse(open(src, encoding="utf-8").read())):
        if isinstance(node, ast.Assign) and any(getattr(t, "id", "") == "__manifest__" for t in node.targets):
            return ast.literal_eval(node.value)
    raise SystemExit("%s has no __manifest__" % src)


def names():
    return sorted(d for d in os.listdir(DIGESTS) if os.path.isfile(os.path.join(DIGESTS, d, d + "_agent.py")))


def run_tests(folder, name):
    out = subprocess.run([sys.executable, "-m", "unittest", "test_%s_agent" % name, "-v"], cwd=folder, capture_output=True, text=True, timeout=600)
    return out.returncode == 0, (out.stdout + out.stderr)


def registry():
    p = os.path.join(controllers(), "registry.json")
    try:
        r = json.load(open(p, encoding="utf-8"))
        if isinstance(r.get("controllers"), dict):
            return r
    except (OSError, ValueError):
        pass
    return {"schema": "rapp-controllers/1", "controllers": {}}


def save_registry(r):
    p = os.path.join(controllers(), "registry.json")
    os.makedirs(controllers(), exist_ok=True)
    with open(p + ".tmp", "w", encoding="utf-8") as f:
        json.dump(r, f, indent=1, sort_keys=True)
    os.replace(p + ".tmp", p)


def install(name):
    if name not in names():
        return 2, "No digest called %s here. Try: list" % name
    src = os.path.join(DIGESTS, name)
    ok, log = run_tests(src, name)
    if not ok:
        return 1, "%s didn't pass its tests, so it isn't installed:\n%s" % (name, log[-2000:])
    to = os.path.join(controllers(), name)
    if os.path.exists(to):
        return 1, "%s is already installed at %s. Uninstall it first to put a new one in." % (name, to)
    m = manifest(name)
    line = m.get("description", "")
    staging = to + ".installing"
    shutil.rmtree(staging, ignore_errors=True)
    shutil.copytree(src, staging, ignore=shutil.ignore_patterns("__pycache__", "state", "herdr"))
    now = datetime.datetime.now().isoformat(timespec="seconds")
    files = lambda *p: os.path.join(staging, *p)
    json.dump({"name": name, "line": line, "status": "staging", "public": True, "digest": m.get("digest", {}), "version": m.get("version")},
              open(files("controller.json"), "w", encoding="utf-8"), indent=1)
    with open(files("chain.jsonl"), "w", encoding="utf-8") as f:
        f.write(json.dumps({"kind": "born", "at": now, "name": name, "line": line, "from": "openrappter local rar", "version": m.get("version")}) + "\n")
    json.dump([{"ask": {"action": "show"}, "expect": {"ok": True}}], open(files("tests.json"), "w", encoding="utf-8"), indent=1)
    os.makedirs(files("proof"), exist_ok=True)
    open(files("proof", "tests.txt"), "w", encoding="utf-8").write("Passed at install, %s:\n%s" % (now, log))
    open(files("index.html"), "w", encoding="utf-8").write(
        "<!doctype html><meta charset=utf-8><title>%s</title><h1>%s</h1><p>%s</p><p>A digest from OpenRappter's local RAR. "
        "Delete this folder to disconnect it.</p>" % (m.get("display_name", name), m.get("display_name", name), line))
    os.replace(staging, to)
    r = registry()
    r["controllers"][name] = {"alias_of": None, "line": line, "public": True, "status": "staging"}
    save_registry(r)
    return 0, "Installed %s. Ask OpenRappter in chat; to disconnect it: python3 rar/rar.py uninstall %s" % (m.get("display_name", name), name)


def uninstall(name):
    to = os.path.join(controllers(), name)
    if not os.path.isdir(to):
        return 1, "%s isn't installed." % name
    agent = os.path.join(to, name + "_agent.py")
    # Stop it first (its own product only); then the folder goes, and with it the connection.
    try:
        subprocess.run([sys.executable, "-c", "import json,sys,importlib.util as u;s=u.spec_from_file_location('d',sys.argv[1]);m=u.module_from_spec(s);s.loader.exec_module(m);"
                        "a=[v for v in vars(m).values() if isinstance(v,type) and v.__name__.endswith('Agent') and v.__module__=='d'][0]();print(a.perform(action='stop'))", agent],
                       capture_output=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        pass
    shutil.rmtree(to)
    r = registry()
    if name in r["controllers"]:
        r["controllers"][name]["status"] = "removed"  # a name once used never changes meaning
        save_registry(r)
    return 0, "Removed %s. It is disconnected from OpenRappter." % name


def main(argv):
    if not argv or argv[0] == "list":
        for n in names():
            m = manifest(n)
            state = "installed" if os.path.isdir(os.path.join(controllers(), n)) else "not installed"
            print("%-10s %-8s %s (%s)" % (n, m.get("version", ""), m.get("display_name", n), state))
        return 0
    if argv[0] == "check" and len(argv) == 2:
        ok, log = run_tests(os.path.join(DIGESTS, argv[1]), argv[1])
        print(log)
        return 0 if ok else 1
    if argv[0] in ("install", "uninstall") and len(argv) == 2:
        code, said = (install if argv[0] == "install" else uninstall)(argv[1])
        print(said)
        return code
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
