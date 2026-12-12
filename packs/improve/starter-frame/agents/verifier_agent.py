"""verifier_agent.py: runs a workspace's tests itself and returns a receipt. Slots come from the frame's config.json.

Nonce-sealed, like BasicFrame.execute: the harness goes over stdin (never to disk) and prints a secret nonce, with the
counts, only after the tests really ran and passed. A test that prints PASS or exits early with 0 cannot forge it.
"""
import hashlib, json, os, re, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
HARNESS = """import sys, unittest
sys.path.insert(0, '.')
r = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.discover('.', pattern='test*.py'))
if r.wasSuccessful():
    print('RAN %d SKIPPED %d OK-{nonce}' % (r.testsRun, len(r.skipped)))
"""


def slots():
    with open(os.path.join(HERE, "..", "config.json"), encoding="utf-8") as f:
        return json.load(f)["slots"]


def run(workspace):
    s = slots()
    nonce = os.urandom(8).hex()
    argv = [sys.executable, "-I", "-"]
    t0 = time.time()
    try:
        p = subprocess.run(argv, input=HARNESS.format(nonce=nonce), cwd=workspace, capture_output=True, text=True,
                           timeout=int(s["verifier.timeout"]), env={"PATH": "/usr/bin:/bin"})
        code, out, last = p.returncode, p.stdout + p.stderr, p.stdout.rstrip()
    except subprocess.TimeoutExpired:
        code, out, last = 124, "timeout", ""
    m = re.search(r"(?:^|\n)RAN (\d+) SKIPPED (\d+) OK-%s$" % nonce, last)
    sealed = code == 0 and m is not None
    ran, skipped = (int(m.group(1)), int(m.group(2))) if m else (0, 0)
    ok = sealed and ran >= int(s["verifier.min_tests"]) and not (s["verifier.fail_on_all_skipped"] and ran and skipped >= ran)
    return {"argv": ["python", "-I", "-", "< sealed harness"], "exit": code, "sealed": sealed, "ran": ran, "skipped": skipped,
            "secs": round(time.time() - t0, 3), "out_sha256": hashlib.sha256(out.encode()).hexdigest(), "ok": ok}
