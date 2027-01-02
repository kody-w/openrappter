"""The OpenRappter home decides who may do what here: approval cards and their answers, settings, sign-ins, who is
paired, hooks, skills, agents, the notifier, often the installed code. An assistant's file tool that could write those
could say yes to its own request. So it writes nothing in the home except the workspace, nothing in the code that is
running, and no file the settings name, wherever that is.

Keep in step with typescript/src/security/protected-files.ts."""

import json
import os
import re
import socket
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
    """A path of Windows that does not say plainly where it lies: a device, a stream of a file, this same computer as if it were
    another one, a file on its way out. No name there has a question mark, and only the drive has a colon."""
    share = re.match(r'\\\\([^\\]*)', path)
    if not share and not re.match(r'[a-z]:', path, re.I):
        return False
    if '?' in path or ':' in path[2:] or re.match(r'[a-z]:\\\$extend(\\|$)', path, re.I):
        return True
    names = ('.', 'localhost', socket.gethostname().lower())
    return bool(share) and (share[1].lower() in names or share[1].startswith('127.'))


def _is(path):
    """Which file or folder it is, however it is reached. Over a share Windows tells only the lower part of both numbers."""
    try:
        it = os.stat(path)
        number = it.st_ino & 0xFFFFFFFFFFFFFFFF
        return (it.st_dev & 0xFFFFFFFF, number) if number not in (0, 0xFFFFFFFFFFFFFFFF) else None  # Those two say that there is none.
    except (OSError, ValueError):
        return None


def _lies_in(path: str, folders) -> object:
    """The nearest folder above a path that is one of these, or None."""
    known = {_is(folder): folder for folder in reversed(folders)}
    known.pop(None, None)
    up = os.path.dirname(path)
    while known:
        if (found := known.get(_is(up))) is not None:
            return found
        if os.path.dirname(up) == up:
            return None
        up = os.path.dirname(up)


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


def _brainstem() -> list:
    """The Brainstem's folder, and the one with its agents when its settings name another. It runs each agent file that lies there."""
    own, plain = os.path.abspath(os.getenv('OPENRAPPTER_HOME') or '.'), os.path.join(os.path.expanduser('~'), '.brainstem')
    root = os.path.join(os.path.dirname(own), '.brainstem') if os.path.basename(own) == '.openrappter' else plain
    kernel, set_ = os.path.join(root, 'src', 'rapp_brainstem'), os.getenv('AGENTS_PATH')
    try:
        with open(os.path.join(kernel, '.env'), encoding='utf-8') as f:
            for line in f:
                name, _, value = line.strip().partition('=')
                if re.sub(r'^export\s+', '', name).strip() == 'AGENTS_PATH':
                    set_ = value.strip().strip('"\'') or set_
    except (FileNotFoundError, NotADirectoryError):
        pass
    return [_real(place) for place in [root, plain] + ([os.path.join(kernel, os.path.expanduser(set_))] if set_ else [])]


def holds_protected(folder) -> bool:
    """Whether the OpenRappter home, the Brainstem, its cards or the running code lie somewhere below a folder."""
    try:
        at = _real(folder)
        if unplaced(at):
            return True
        places = [home_dir(), _CODE, *_brainstem()] + ([os.environ['OPENRAPPTER_NEEDS_DIR']] if os.getenv('OPENRAPPTER_NEEDS_DIR') else [])
        places = [_real(place) for place in places]
        return any(_within(place, at) or _lies_in(os.path.join(place, '.'), [at]) for place in places)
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
            if (place == at or _is(place) and _is(place) == _is(at)) and not os.path.isdir(place):
                return True
        if _within(at, root):
            workspace = os.path.join(root, 'workspace')
            return at == workspace or not _within(at, workspace)
        code = _real(_CODE)
        brain = _brainstem()
        if _within(at, code) or any(_within(at, folder) for folder in brain):
            return True
        workspace = os.path.join(root, 'workspace')
        near = _lies_in(at, [root, os.path.join(root, 'needs'), code, workspace, *brain] + ([_real(needs)] if needs else []))
        return near is not None and near != workspace
    except Exception:
        return True
