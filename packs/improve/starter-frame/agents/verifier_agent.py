"""verifier_agent.py: runs a workspace's tests itself and returns a receipt. Slots come from the frame's config.json."""
import hashlib, json, os, re, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))


def slots():
    with open(os.path.join(HERE, "..", "config.json"), encoding="utf-8") as f:
        return json.load(f)["slots"]


def run(workspace):
    s = slots()
    argv = [sys.executable, "-m", "unittest", "discover", "-s", ".", "-p", "test*.py", "-v"]
    t0 = time.time()
    try:
        p = subprocess.run(argv, cwd=workspace, capture_output=True, text=True, timeout=int(s["verifier.timeout"]))
        code, out = p.returncode, p.stdout + p.stderr
    except subprocess.TimeoutExpired:
        code, out = -9, "timeout"
    m = re.search(r"^Ran (\d+) tests?", out, re.M)
    ran = int(m.group(1)) if m else 0
    skipped = len(re.findall(r" \.\.\. skipped", out))
    ok = code == 0
    if ran < int(s["verifier.min_tests"]):
        ok = False
    if s["verifier.fail_on_all_skipped"] and ran and skipped >= ran:
        ok = False
    return {"argv": argv[1:], "exit": code, "ran": ran, "skipped": skipped, "secs": round(time.time() - t0, 3),
            "out_sha256": hashlib.sha256(out.encode()).hexdigest(), "ok": ok}
