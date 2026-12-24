"""A fake signed-in Brainstem for repro tests: answers /health and /chat on a free port, never on 7071/7181/18790."""
import json, os, socket, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

DIR = sys.argv[1]
os.makedirs(DIR, exist_ok=True)

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _send(self, obj, code=200):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        if self.path.rstrip("/") == "/health": return self._send({"status": "ok", "copilot": os.environ.get("FAKE_COPILOT", "\u2713"), "brainstem_dir": DIR, "agents": [], "model": "fake"})
        self._send({"error": "nope"}, 404)
    def do_POST(self):
        if os.environ.get("FAKE_LOG"): open(os.environ["FAKE_LOG"], "a").write(self.path + "\n")
        n = int(self.headers.get("Content-Length") or 0); body = json.loads(self.rfile.read(n) or b"{}")
        if self.path.rstrip("/") == "/login": return self._send({"user_code": "FAKE-0001", "verification_uri": "https://github.com/login/device"})
        if self.path.rstrip("/") == "/login/poll": return self._send({"status": "pending"})
        if self.path.rstrip("/") in ("/chat", "/api/chat"): return self._send({"response": "FAKE-BRAINSTEM heard: " + body.get("message", "")[-80:]})
        self._send({"error": "nope"}, 404)

s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
assert port not in (7071, 7181, 18790)
srv = HTTPServer(("127.0.0.1", port), H)
print(port, flush=True)
srv.serve_forever()
