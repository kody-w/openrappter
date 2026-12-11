"""Where the keeper looks on this machine. Nothing personal is built in: set paths in a settings file or the environment.

Order: environment variable, then the settings file, then the neutral default.
Settings file: $KEEPER_SETTINGS, else ~/.openrappter/keeper/settings.json, e.g.
    {"brainstem_src": "~/my-brainstem", "stay_up": "~/my-stay-up"}
"""

import json
import os

DEFAULTS = {
    "brainstem_src": "~/.openrappter/brainstem",
    "stay_up": "~/.openrappter/stay-up",
}
ENV = {"brainstem_src": "KEEPER_BRAINSTEM_SRC", "stay_up": "KEEPER_STAY_UP"}


def settings_file():
    return os.path.expanduser(os.environ.get("KEEPER_SETTINGS") or "~/.openrappter/keeper/settings.json")


def _file():
    try:
        data = json.load(open(settings_file(), encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def get(name):
    value = os.environ.get(ENV[name]) or _file().get(name) or DEFAULTS[name]
    return os.path.expanduser(str(value))


def brainstem_src():
    return get("brainstem_src")


def stay_up():
    return get("stay_up")
