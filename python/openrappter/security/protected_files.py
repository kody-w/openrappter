"""The OpenRappter home decides who may do what here: approval cards and their answers, settings, sign-ins, who is
paired, hooks, skills, agents, the notifier, often the installed code. An assistant's file tool that could write those
could say yes to its own request. So it writes nothing in the home except the workspace, nothing in the code that is
running, and no file the settings name, wherever that is.

Keep in step with typescript/src/security/protected-files.ts."""

import json
import os
import re
import sys
from pathlib import Path

from openrappter import home_dir

_CODE = Path(__file__).resolve().parents[2]
if _CODE.name == 'python' and (_CODE.parent / 'typescript').is_dir():
    _CODE = _CODE.parent  # A checkout: the other runtime beside this one is code too.


def one_spelling(path: str) -> str:
    """Windows writes one place in several ways, and realpath can give back the long one. Paths of other systems stay as they are."""
    return re.sub(r'^\\\\\?\\(?:(UNC\\)|(?=[A-Za-z]:))', lambda m: '\\\\' if m[1] else '', path, flags=re.I)


def unplaced(path: str) -> bool:
    """A path of Windows that does not say where in the person's folders it lies: a device, a whole drive as a share, a file on its way out."""
    return re.match(r'\\\\[?.]\\|\\\\[^\\]+\\[a-z]\$(\\|$)|[a-z]:\\\$extend(\\|$)', path, re.I) is not None


def _real(path) -> str:
    # realpath follows links, also when the file itself does not exist yet.
    text = one_spelling(os.path.realpath(os.path.expanduser(str(path))))
    return text.lower() if sys.platform in ('win32', 'darwin') else text


def _within(file: str, root: str) -> bool:
    return file == root or file.startswith(root if root.endswith(os.sep) else root + os.sep)


def _named(value):
    """Every word in the settings that may be a file: a notifier, a stand-in's program, its list of known machines."""
    if isinstance(value, str):
        yield value
        for word in re.findall(r"\"[^\"]*\"|'[^']*'|[^\s'\"]+", value):
            yield re.sub(r"^(['\"])(.*)\1$", r'\2', word)
    elif isinstance(value, dict):
        for item in value.values():
            yield from _named(item)
    elif isinstance(value, list):
        for item in value:
            yield from _named(item)


def in_git_folder(path) -> bool:
    """Whether a path lies in a repository's own .git folder, or is one: its settings and hooks are programs git starts."""
    for part in re.split(r'[/\\]', str(path)):
        name = re.sub('[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]', '', part).split(':')[0]
        if re.fullmatch(r'(\.git|git~\d+)[. ]*', name, re.I):
            return True
    return False


def holds_protected(folder) -> bool:
    """Whether the OpenRappter home, its cards or the running code lie somewhere below a folder."""
    try:
        at = _real(folder)
        if unplaced(at):
            return True
        places = [home_dir(), _CODE] + ([os.environ['OPENRAPPTER_NEEDS_DIR']] if os.getenv('OPENRAPPTER_NEEDS_DIR') else [])
        return any(_within(_real(place), at) for place in places)
    except Exception:
        return True


def is_protected_file(path) -> bool:
    """Whether a file is one an assistant's file tool must not write. What cannot be checked counts as protected."""
    try:
        at = _real(path)
        if unplaced(at) or in_git_folder(at) or in_git_folder(path):
            return True
        home = home_dir()
        root = _real(home)
        needs = os.getenv('OPENRAPPTER_NEEDS_DIR')
        if needs and _within(at, _real(needs)):
            return True
        settings = None
        try:
            settings = json.loads((home / 'config.json').read_text(encoding='utf-8'))
        except FileNotFoundError:
            pass
        for word in _named([settings, os.getenv('OPENRAPPTER_NEEDS_NOTIFY')]):
            if '\0' in word or not word.strip():
                continue
            place = _real(home / os.path.expanduser(word))
            if place == at and not os.path.isdir(place):
                return True
        if _within(at, root):
            workspace = os.path.join(root, 'workspace')
            return at == workspace or not _within(at, workspace)
        return _within(at, _real(_CODE))
    except Exception:
        return True
