"""A copy of the program with an empty home, for the checks that ask it real questions (how-quick.py, interview.py). It thinks
with the sign-in of this computer's Brainstem, which it only reads. The copy and its home are gone afterwards."""
import contextlib, json, os, shutil, subprocess, tempfile, time, urllib.request


@contextlib.contextmanager
def fresh_copy(program, port):
    """-> (address, home)"""
    home, theirs, at = tempfile.mkdtemp(prefix="fresh-"), os.path.expanduser("~/.brainstem"), "http://127.0.0.1:%d" % port
    env = {k: os.environ[k] for k in ("PATH", "TMPDIR", "LANG", "SYSTEMROOT", "TEMP") if k in os.environ}
    env.update(HOME=home, USERPROFILE=home, OPENRAPPTER_NO_SIDE_EFFECTS="1", OPENRAPPTER_LAN_ALONE="1",
               OPENRAPPTER_BRAINSTEM_DIR=os.path.join(theirs, "src", "rapp_brainstem"), OPENRAPPTER_PYTHON=os.path.join(theirs, "venv", "bin", "python"))
    p = subprocess.Popen([os.path.abspath(program), "--mind-serve", "--port", str(port)], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(60):
            try:
                urllib.request.urlopen(at + "/health", timeout=5).read()
                break
            except OSError:
                time.sleep(0.5)
        else:
            raise SystemExit("the copy did not answer")
        yield at, home
    finally:
        p.terminate()
        p.wait()
        shutil.rmtree(home, ignore_errors=True)


def ask(at, words, wait=180, **more):
    """One question. -> (the reply, how long it took)"""
    t = time.time()
    r = urllib.request.Request(at + "/chat", json.dumps(dict(more, user_input=words)).encode(), {"Content-Type": "application/json"})
    v = json.load(urllib.request.urlopen(r, timeout=wait))
    return v, time.time() - t
