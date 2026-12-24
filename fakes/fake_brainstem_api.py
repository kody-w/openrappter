"""A recorded fake of the Brainstem API (contracts/brainstem-api.v1.md): GET /health, POST /chat, GET /agents.

Usage: fake_brainstem_api.py <port> <agents dir>. Never on the person's ports. Prints the port once it listens.
"""
import json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, HTTPServer

PORT, AGENTS = int(sys.argv[1]), sys.argv[2]
assert PORT not in (7071, 7181, 18790)


def files():
    return sorted(f for f in os.listdir(AGENTS) if f.endswith(".py")) if os.path.isdir(AGENTS) else []


class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def _send(self, obj, code=200):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)

    def do_GET(self):
        p = self.path.rstrip("/")
        if p == "/health":
            return self._send({"status": "ok", "copilot": "\u2713", "version": "0.6.17-fake", "model": "fake", "agents": [f[:-3] for f in files()], "brainstem_dir": os.path.dirname(AGENTS)})
        if p == "/agents":
            return self._send({"files": [{"filename": f, "agents": [f[:-3]]} for f in files()]})
        self._send({"error": "nope"}, 404)

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(n) or b"{}")
        if self.path.rstrip("/") == "/chat":
            asked = body.get("user_input") or body.get("message") or ""
            return self._send({"response": "FAKE-BRAINSTEM heard: " + asked[-80:], "agent_logs": "", "session_id": body.get("session_id") or "s1"})
        self._send({"error": "nope"}, 404)


srv = HTTPServer(("127.0.0.1", PORT), H)
if os.environ.get("FAKE_BS_PIDFILE"):
    open(os.environ["FAKE_BS_PIDFILE"], "a").write(f"{os.getpid()}\n")
print(PORT, flush=True)


def _watch():
    # A throwaway world removes its folder when it ends; the fake goes with it, even if nobody caught its pid.
    while os.path.isdir(AGENTS):
        time.sleep(1)
    os._exit(0)


threading.Thread(target=_watch, daemon=True).start()
srv.serve_forever()
