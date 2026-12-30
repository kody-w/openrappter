"""
ask_controllers_agent.py: hand a job to the controllers home when no other agent here can do it.

A plain agent file. It knows one thing about where it runs: SYNAPSE_SOCKET names a local socket file that answers
the Brainstem /chat route for any home. It sends the job to the home named "controllers" (override with
CONTROLLERS_HOME) and returns that home's answer. SYNAPSE_HOPS is passed on plus one.
"""

import json
import os
import socket

from agents.basic_agent import BasicAgent


__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/ask_controllers_agent",
    "version": "1.0.0",
    "display_name": "Ask controllers",
    "description": "Hands a job no other agent here can do to the controllers home and returns its answer.",
    "author": "OpenRappter",
    "tags": ["homes", "controllers"],
    "category": "core",
    "requires_env": ["SYNAPSE_SOCKET"],
    "example_call": "How many brainstems are running right now?",
}


def _post(sock_path, body, timeout=300):
    data = json.dumps(body).encode("utf-8")
    head = ("POST /chat HTTP/1.1\r\nHost: home\r\nContent-Type: application/json\r\n"
            "Content-Length: %d\r\nConnection: close\r\n\r\n" % len(data)).encode("ascii")
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(timeout)
    try:
        s.connect(sock_path)
        s.sendall(head + data)
        chunks = []
        while True:
            c = s.recv(65536)
            if not c:
                break
            chunks.append(c)
    finally:
        s.close()
    raw = b"".join(chunks).decode("utf-8", "replace")
    return json.loads(raw.split("\r\n\r\n", 1)[-1])


class AskControllersAgent(BasicAgent):
    def __init__(self):
        self.name = "AskControllers"
        self.metadata = {
            "name": self.name,
            "description": (
                "LAST RESORT. Use ONLY when none of your other tools can do the job and it needs a tool on this "
                "computer: watching memory, running brainstems and processes, videos, apps, repos, sites, devices. "
                "Never use it for plain questions, math, writing, or anything your other tools already do."
            ),
            "parameters": {
                "type": "object",
                "properties": {"job": {"type": "string", "description": "The whole job, in plain words."}},
                "required": ["job"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        job = str(kwargs.get("job") or "").strip()
        sock = os.environ.get("SYNAPSE_SOCKET")
        home = os.environ.get("CONTROLLERS_HOME") or "controllers"
        if not job:
            return json.dumps({"status": "error", "message": "say the job"})
        if not sock:
            return json.dumps({"status": "error", "message": "the controllers are not reachable from here"})
        hops = int(os.environ.get("SYNAPSE_HOPS") or 0) + 1
        try:
            r = _post(sock, {"home": home, "user_input": job, "hops": hops})
        except Exception as e:
            return json.dumps({"status": "error", "message": "could not reach the controllers: %s" % e})
        if r.get("error"):
            return json.dumps({"status": "error", "message": r["error"]})
        return json.dumps({"status": "success", "answer": r.get("response")})
