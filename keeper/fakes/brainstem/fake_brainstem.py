#!/usr/bin/env python3
"""A recorded fake of the Brainstem's HTTP API (contracts/brainstem-api.v1.md), for consumer contract tests.

Usage: fake_brainstem.py PORT [KERNEL_DIR]. Answers GET /health, GET /agents and POST /chat with the recorded shapes.
With KERNEL_DIR it reports the agents in KERNEL_DIR/agents, and its answers depend on soul.md, the agents and the
memory files there, so two Brainstems with the same soul, agents and memory give the same answers. Set
FAKE_BRAINSTEM_SIGNED_OUT=1 to answer as a Brainstem that needs sign-in."""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
RECORDED = json.load(open(os.path.join(HERE, "brainstem-health.json")))
KERNEL = sys.argv[2] if len(sys.argv) > 2 else None


def agents():
    if not KERNEL:
        return RECORDED["agents"]
    d = os.path.join(KERNEL, "agents")
    return sorted(f[:-3] for f in os.listdir(d) if f.endswith("_agent.py")) if os.path.isdir(d) else []


def mind():
    if not KERNEL:
        return ""
    soul = open(os.path.join(KERNEL, "soul.md")).read().strip().splitlines()[:1] if os.path.exists(os.path.join(KERNEL, "soul.md")) else []
    mem = []
    for root, _, files in os.walk(os.path.join(KERNEL, ".brainstem_data")):
        for f in sorted(files):
            mem.append(open(os.path.join(root, f), "rb").read())
    import hashlib
    return f" soul={soul[0] if soul else '-'}; agents={','.join(agents())}; memory={hashlib.sha256(b''.join(sorted(mem))).hexdigest()[:12]}"


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            h = dict(RECORDED, agents=agents())
            if os.environ.get("FAKE_BRAINSTEM_SIGNED_OUT"):
                # The real Brainstem with no GitHub token answers this way (brainstem-v0.6.16 /health).
                h["status"] = "unauthenticated"
                h.pop("copilot", None)
                h["auth_error"] = None
            return self.send(200, h)
        if self.path == "/agents":
            return self.send(200, {"agents": [{"name": n} for n in agents()]})
        self.send(404, {"error": "not found"})

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(n) or b"{}")
        if self.path != "/chat":
            return self.send(404, {"error": "not found"})
        q = body.get("user_input", "")
        if not isinstance(q, str) or not q:
            return self.send(400, {"error": "user_input is required"})
        tail = q.rsplit("Question:", 1)[-1].strip()
        if "JSON array" in q:
            reply = '[{"command": "summary", "args": [], "outside_own_rar": false}]'
        else:
            reply = f"Recorded answer to: {tail[:80]}.{mind()}"
        self.send(200, {"response": reply, "session_id": body.get("session_id") or "s1"})


if __name__ == "__main__":
    if KERNEL and os.path.exists(os.path.join(KERNEL, "BROKEN")):
        sys.exit("this build is broken")
    HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
