"""Run a proof (a judge, a hand try) with no inherited OpenRappter settings, so it can never reach a mind it did not
start. Every OPENRAPPTER_* variable from the parent is dropped; only the ones named with --keep NAME=VALUE are set.
Then, before the run starts, it fails closed if any kept address points at a port that is not on the --allow list.
Usage: python3 run-clean.py [--keep NAME=VALUE ...] [--allow PORT ...] -- <command ...>"""
import os, re, subprocess, sys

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

def main(argv):
    keep, allow, i = [], [], 0
    while i < len(argv) and argv[i] != "--":
        if argv[i] == "--keep": keep.append(argv[i + 1]); i += 2
        elif argv[i] == "--allow": allow.append(argv[i + 1]); i += 2
        else: raise SystemExit("usage: run-clean.py [--keep NAME=VALUE] [--allow PORT] -- command")
    cmd = argv[i + 1:]
    if not cmd: raise SystemExit("usage: run-clean.py [--keep NAME=VALUE] [--allow PORT] -- command")
    return subprocess.call(cmd, env=clean_env(dict(os.environ), keep, allow))

if __name__ == "__main__": sys.exit(main(sys.argv[1:]))
