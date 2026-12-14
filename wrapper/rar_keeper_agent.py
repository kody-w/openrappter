"""RarKeeper keeps every agent and Brainstem on this computer filed in your RAR.

A thin Brainstem agent: it calls the `rar-keeper` program and hands back its plain-words answer, so your Brainstem
can use the keeper by chat. Everything real happens in `rar-keeper` (https://github.com/kody-w/rar-keeper).
Run alone: `python3 rar_keeper_agent.py summary` (any rar-keeper command works; unknown words print help).
"""

import os
import shutil
import subprocess
import sys
from pathlib import Path

try:
    from agents.basic_agent import BasicAgent
except ImportError:  # run on its own
    BasicAgent = object

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@kody-w/rar_keeper_agent",
    "version": "1.0.0",
    "display_name": "RarKeeper",
    "description": "Files every agent and Brainstem on this computer in your RAR, looks after your Brainstem, and answers what you have and what changed.",
    "author": "kody-w",
    "tags": ["rar", "registry", "keeper", "brainstem", "organize"],
    "category": "core",
    "quality_tier": "community",
    "requires_env": [],
    "dependencies": ["@rapp/basic_agent"],
}

ACTIONS = ["summary", "orphans", "adopt", "undo", "log", "list", "show", "changes", "installed", "rars", "discover",
           "follow", "mute", "unmute", "dedupe", "federation", "doctor", "needs", "morning", "digest", "ask"]
INSTALL = "curl -fsSL https://kody-w.github.io/rar-keeper/install.sh | sh"


def find_binary():
    for p in [os.environ.get("RAR_KEEPER_BIN"), shutil.which("rar-keeper"),
              str(Path.home() / ".rar-keeper" / "bin" / "rar-keeper"), str(Path.home() / ".local" / "bin" / "rar-keeper"),
              str(Path.home() / ".cargo" / "bin" / "rar-keeper")]:
        if p and os.path.isfile(p) and os.access(p, os.X_OK):
            return p
    return None


def call(words):
    exe = find_binary()
    if not exe:
        return f"The keeper isn't installed on this computer yet. One line sets it up: {INSTALL}"
    try:
        r = subprocess.run([exe, *words], capture_output=True, text=True, timeout=600)
    except subprocess.TimeoutExpired:
        return "The keeper took too long to answer; it keeps working in the background."
    return (r.stdout or r.stderr).strip() or "All set."


class RarKeeperAgent(BasicAgent):
    def __init__(self):
        self.name = "RarKeeper"
        self.metadata = {
            "name": self.name,
            "description": ("The keeper. Use it when the user asks what agents they have ('summary'), "
                            "whether everything is filed ('orphans'), to file a new agent ('adopt'), to put something back "
                            "('undo'), what changed ('changes'), or anything about their RARs or Brainstem ('ask' with a "
                            "question). It files agents into the user's own RAR by itself and every change can be undone."),
            "parameters": {"type": "object", "properties": {
                "action": {"type": "string", "enum": ACTIONS, "description": "what to do"},
                "query": {"type": "string", "description": "words: an agent to find, a path to file, or a question for 'ask'"},
                "rar": {"type": "string", "description": "limit to one RAR, e.g. owner/repo"}},
                "required": ["action"]},
        }
        if BasicAgent is not object:
            super().__init__(self.name, self.metadata)

    def perform(self, **kw) -> str:
        action = kw.get("action") or "summary"
        if action not in ACTIONS:
            return f"Unknown action {action!r}. Use one of: {', '.join(ACTIONS)}."
        words = [action] + ([kw["query"]] if kw.get("query") else []) + (["--rar", kw["rar"]] if kw.get("rar") else [])
        return call(words)


if __name__ == "__main__":
    print(call(sys.argv[1:] or ["summary"]))
