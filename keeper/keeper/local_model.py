"""The local model plug: one setting picks MLX (Apple silicon, via simonw/llm-mlx) or Ollama. Nothing leaves the machine.

Setting (first found wins): env KEEPER_MODEL="mlx:<model>" or "ollama:<model>", else ~/.openrappter/keeper/model.json
{"plug": "mlx"|"ollama", "model": "..."}, else MLX with the default model when its venv exists, else Ollama.
MLX runs only from the keeper's own venv (~/.openrappter/keeper/venv), never system Python.
"""
from __future__ import annotations

import json
import os
import pwd
import re
import subprocess
import urllib.request
from pathlib import Path

OWNER = Path(pwd.getpwuid(os.getuid()).pw_dir)  # the real home, even when a proof or test points HOME elsewhere
KEEPER = OWNER / ".openrappter" / "keeper"
MLX_DEFAULT = "mlx-community/Llama-3.2-3B-Instruct-4bit"
OLLAMA_DEFAULT = "llama3.2"


def setting() -> dict:
    env = os.environ.get("KEEPER_MODEL")
    if env and ":" in env:
        plug, model = env.split(":", 1)
        return {"plug": plug, "model": model}
    f = KEEPER / "model.json"
    if f.exists():
        try:
            d = json.loads(f.read_text())
            if d.get("plug") in ("mlx", "ollama"):
                return {"plug": d["plug"], "model": d.get("model") or (MLX_DEFAULT if d["plug"] == "mlx" else OLLAMA_DEFAULT)}
        except ValueError:
            pass
    if (KEEPER / "venv" / "bin" / "llm").exists():
        return {"plug": "mlx", "model": MLX_DEFAULT}
    return {"plug": "ollama", "model": OLLAMA_DEFAULT}


def complete(prompt: str, plug: dict | None = None, timeout: int = 180) -> str:
    s = plug or setting()
    if s["plug"] == "mlx":
        llm = str(KEEPER / "venv" / "bin" / "llm")
        r = subprocess.run(["nice", llm, "-m", s["model"], "-o", "temperature", "0", "--no-log"],
                           input=prompt, capture_output=True, text=True, timeout=timeout,
                           env=dict(os.environ, HF_HOME=str(OWNER / ".cache" / "huggingface"), HF_HUB_OFFLINE="1",
                                    LLM_USER_PATH=str(OWNER / "Library" / "Application Support" / "io.datasette.llm")))
        if r.returncode:
            raise RuntimeError(f"mlx failed: {r.stderr.strip()[-300:]}")
        return r.stdout
    if s["plug"] == "ollama":
        host = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434")
        body = json.dumps({"model": s["model"], "prompt": prompt, "stream": False, "format": "json",
                           "options": {"temperature": 0}}).encode()
        req = urllib.request.Request(host + "/api/generate", body, {"Content-Type": "application/json"})
        return json.loads(urllib.request.urlopen(req, timeout=timeout).read())["response"]
    raise ValueError(f"unknown plug {s['plug']!r} (mlx or ollama; the cloud is allowed only through the veil)")


def json_reply(text: str) -> dict:
    """Pull the first JSON object out of a model reply (small models wrap it in prose or fences)."""
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        return {}
    try:
        return json.loads(m.group(0))
    except ValueError:
        return {}
