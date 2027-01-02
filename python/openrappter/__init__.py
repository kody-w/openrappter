"""openrappter - Local-first AI agent powered by GitHub Copilot SDK"""

import os
from pathlib import Path

__version__ = "5.0.0"


def home_dir() -> Path:
    return Path(os.getenv("OPENRAPPTER_HOME") or "~/.openrappter").expanduser()
