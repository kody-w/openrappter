"""
ask_home_agent.py: ask another home a question and bring back its answer.

A plain agent file. It knows one thing about where it runs: the environment variable SYNAPSE_SOCKET names a
local socket file that answers the Brainstem /chat route for any home ({"home": name, "user_input": text}).
SYNAPSE_HOPS says how deep this chat already is; the agent passes it on plus one, so homes cannot ask each other
forever (the host refuses past its limit).
"""

import json
import os
import socket

from agents.basic_agent import BasicAgent


__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@openrappter/ask_home_agent",
    "version": "1.0.0",
    "display_name": "Ask another home",
    "description": "Asks another AI home on this computer a question and returns its answer.",
    "author": "OpenRappter",
    "tags": ["homes", "ask"],
    "category": "core",
    "requires_env": ["SYNAPSE_SOCKET"],
    "example_call": "Ask the home h02 what its name is.",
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


class AskHomeAgent(BasicAgent):
    def __init__(self):
        self.name = "AskHome"
        self.metadata = {
            "name": self.name,
            "description": (
                "Asks another AI home on this computer a question and returns its answer. "
                "Use when the user asks you to check with, ask, or consult another home by name."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "home": {"type": "string", "description": "The other home's name, e.g. h02."},
                    "question": {"type": "string", "description": "What to ask that home, in full."},
                },
                "required": ["home", "question"],
            },
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        home = str(kwargs.get("home") or "").strip()
        question = str(kwargs.get("question") or "").strip()
        sock = os.environ.get("SYNAPSE_SOCKET")
        if not home or not question:
            return json.dumps({"status": "error", "message": "say which home and what to ask"})
        if not sock:
            return json.dumps({"status": "error", "message": "no other homes are reachable from here"})
        hops = int(os.environ.get("SYNAPSE_HOPS") or 0) + 1
        try:
            r = _post(sock, {"home": home, "user_input": question, "hops": hops})
        except Exception as e:
            return json.dumps({"status": "error", "message": "could not reach %s: %s" % (home, e)})
        if r.get("error"):
            return json.dumps({"status": "error", "home": home, "message": r["error"]})
        return json.dumps({"status": "success", "home": home, "answer": r.get("response")})
