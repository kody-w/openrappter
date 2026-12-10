"""A mind address set in the parent never leaks into a proof run, and a kept address to a port the run did not start is refused."""
import importlib.util, json, os, subprocess, sys
sys.dont_write_bytecode = True
here = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); rc = os.path.join(here, "scripts", "run-clean.py")
env = dict(os.environ, OPENRAPPTER_MIND="http://127.0.0.1:7130", OPENRAPPTER_KERNEL_DIR="/somewhere")
out = subprocess.run([sys.executable, rc, "--keep", "OPENRAPPTER_OWN_PORT=1", "--", sys.executable, "-c",
                      "import os,json;print(json.dumps({k:v for k,v in os.environ.items() if k.startswith('OPENRAPPTER_')}))"], env=env, capture_output=True, text=True)
got = json.loads(out.stdout.strip().splitlines()[-1])
assert got == {"OPENRAPPTER_OWN_PORT": "1"}, got
bad = subprocess.run([sys.executable, rc, "--keep", "OPENRAPPTER_MIND=http://127.0.0.1:7130", "--", sys.executable, "-c", "print('ran')"], capture_output=True, text=True)
assert bad.returncode != 0 and "ran" not in bad.stdout and "refused" in bad.stderr, (bad.stdout, bad.stderr)
ok = subprocess.run([sys.executable, rc, "--keep", "OPENRAPPTER_MIND=http://127.0.0.1:18797", "--allow", "18797", "--", sys.executable, "-c", "print('ran')"], capture_output=True, text=True)
assert ok.returncode == 0 and "ran" in ok.stdout
print("ok")
