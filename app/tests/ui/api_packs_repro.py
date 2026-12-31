"""Repro (release-prep, .dmg pack e2e): the picker step failed with "HTTP Error 404".
Found: /api/packs answers 200 (an empty list when the app has no packs); the 404 is `POST /api/try/dev`, which says
"no starter packs in this build" when the installed app carries no Resources/packs (the .dmg/packaging blocker).
Starts `synapse pack` the way e2e/pack_e2e.py check_picker does and asks for the list.
Run: HOME=<scratch> python3 tests/ui/api_packs_repro.py <bin dir> <packs dir>   (exit 0 = 200 with a JSON list)"""
import json, os, socket, subprocess, sys, tempfile, time, urllib.error, urllib.request

BAD_PORTS = {7071, 7181, 18790}

def free_port():
    while True:
        s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close()
        if p not in BAD_PORTS: return p

def main(bin_dir, packs_dir):
    root = os.path.join(os.environ.get("HOME", "."), "pack-root"); os.makedirs(root, exist_ok=True)
    port = free_port()
    p = subprocess.Popen([os.path.join(bin_dir, "synapse"), "pack", "--root", root, "--port", str(port)],
                         env={**os.environ, "OPENRAPPTER_PACKS": packs_dir}, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    base = f"http://127.0.0.1:{port}"
    try:
        for _ in range(50):
            try: urllib.request.urlopen(base + "/", timeout=2); break
            except OSError: time.sleep(0.2)
        try:
            r = urllib.request.urlopen(base + "/api/packs", timeout=5); body = json.loads(r.read())
            ok = r.status == 200 and isinstance(body, list) and len(body) > 0
            print("status", r.status, "packs", len(body) if isinstance(body, list) else body)
            t = urllib.request.Request(base + "/api/try/dev", data=b"", method="POST", headers={"X-Pack": "1"})
            try: urllib.request.urlopen(t, timeout=60); print("try/dev 200")
            except urllib.error.HTTPError as e: print("try/dev", e.code, e.read()[:80]); ok = False
        except urllib.error.HTTPError as e:
            print("status", e.code); ok = False
    finally:
        p.kill(); err = p.communicate()[1].decode(errors="replace")[-400:]
        if err.strip(): print("stderr:", err)
    return 0 if ok else 1

if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2]))
