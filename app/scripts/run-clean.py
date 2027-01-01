"""Run a proof (a judge, a hand try) with no inherited OpenRappter settings, so it can never reach a mind it did not
start. Every OPENRAPPTER_* variable from the parent is dropped; only the ones named with --keep NAME=VALUE are set.
Then, before the run starts, it fails closed if any kept address points at a port that is not on the --allow list.
It also guards the machine: it refuses to start when the disk has less than 15 GB free (OPENRAPPTER_DISK_MIN_GB or
--min-free-gb changes it), gives the run its own temp folder and removes it after, so test homes never pile up, and can
run one clean-up command after (--after "cargo clean").
Usage: python3 run-clean.py [--keep NAME=VALUE ...] [--allow PORT ...] [--min-free-gb N] [--after CMD] -- <command ...>"""
import os, re, shutil, shlex, subprocess, sys, tempfile

def clean_env(parent, keep, allow):
    env = {k: v for k, v in parent.items() if not k.startswith("OPENRAPPTER_")}
    for kv in keep:
        k, _, v = kv.partition("="); env[k] = v
    for k, v in env.items():
        if not k.startswith("OPENRAPPTER_"): continue
        for port in re.findall(r"(?:127\.0\.0\.1|localhost):(\d+)", v):
            if port not in allow and k != "OPENRAPPTER_OWN_PORT":
                raise SystemExit("refused: %s points at port %s, which this run did not start" % (k, port))
    return env

def free_gb(path):
    return shutil.disk_usage(path).free / 1e9

def main(argv):
    keep, allow, after, i = [], [], None, 0
    need = float(os.environ.get("OPENRAPPTER_DISK_MIN_GB", "15"))
    while i < len(argv) and argv[i] != "--":
        if argv[i] == "--keep": keep.append(argv[i + 1]); i += 2
        elif argv[i] == "--allow": allow.append(argv[i + 1]); i += 2
        elif argv[i] == "--min-free-gb": need = float(argv[i + 1]); i += 2
        elif argv[i] == "--after": after = argv[i + 1]; i += 2
        else: raise SystemExit("usage: run-clean.py [--keep NAME=VALUE] [--allow PORT] [--min-free-gb N] [--after CMD] -- command")
    cmd = argv[i + 1:]
    if not cmd: raise SystemExit("usage: run-clean.py [--keep NAME=VALUE] [--allow PORT] [--min-free-gb N] [--after CMD] -- command")
    have = free_gb(os.path.expanduser("~"))
    if have < need:
        print("Not started: this computer has %.1f GB free, and a run needs at least %.0f GB." % (have, need), file=sys.stderr)
        return 3
    env = clean_env(dict(os.environ), keep, allow)
    run_tmp = tempfile.mkdtemp(prefix="openrappter-run-")
    for k in ("TMPDIR", "TEMP", "TMP"): env[k] = run_tmp
    try:
        return subprocess.call(cmd, env=env)
    finally:
        shutil.rmtree(run_tmp, ignore_errors=True)
        if after: subprocess.call(shlex.split(after) if os.name != "nt" else after, shell=(os.name == "nt"), env=env)

if __name__ == "__main__": sys.exit(main(sys.argv[1:]))
