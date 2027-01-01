"""git_safety asks what a git command may start. This asks where it writes and what the repository there starts: a pull
into the OpenRappter home writes an answer to an approval card as surely as the file tool would.

Keep in step with typescript/src/security/git-places.ts."""

import os
import re
import subprocess
import sys
from typing import Optional

from openrappter.security.git_safety import shell_words
from openrappter.security.protected_files import holds_protected, in_git_folder, is_protected_file

_READS = {
    'blame', 'cat-file', 'check-ignore', 'config', 'describe', 'diff', 'for-each-ref', 'fsck', 'grep', 'help', 'log',
    'ls-files', 'ls-remote', 'ls-tree', 'merge-base', 'rev-list', 'rev-parse', 'shortlog', 'show', 'show-ref', 'status',
    'version',
}
_OWN = "OpenRappter's own files (approvals, settings, sign-ins, code)"


def _filled(p: str) -> bool:
    """The shell would fill it in, and only then is it known."""
    return re.search(r'[*?\[]|^~[^/\\]', p) is not None


def _at(directory: str, p: str) -> str:
    return os.path.normpath(os.path.join(directory, os.path.expanduser(p)))


def _parts(words, cwd):
    """The folder git is told to work in, whether that is unclear, its subcommand and the rest."""
    words, directory, unclear = list(words), cwd, False
    while words and words[0].startswith('-'):
        if words.pop(0) != '-C':
            continue
        to = words.pop(0) if words else ''
        unclear = unclear or _filled(to)
        directory = _at(directory, to)
    return directory, unclear, words[0] if words else '', words[1:]


def git_env(command: str = '', env=None) -> dict:
    """Settings that win over the repository's own, for every git command an assistant's shell runs."""
    env = dict(os.environ if env is None else env)
    try:
        at = int(env.get('GIT_CONFIG_COUNT') or 0)
    except ValueError:
        at = 0
    # A folder that only looks like a repository can carry any settings; and "status" starts whatever fsmonitor names.
    wins = [('safe.bareRepository', 'explicit'), ('core.fsmonitor', 'false')]
    # Even "status" may start a hook. A command that only reads has no use for one.
    if _parts((shell_words(command) or [])[1:], '')[2] in _READS:
        wins.append(('core.hooksPath', os.devnull))
    for i, (key, value) in enumerate(wins, at):
        env[f'GIT_CONFIG_KEY_{i}'], env[f'GIT_CONFIG_VALUE_{i}'] = key, value
    env.update(GIT_CONFIG_COUNT=str(at + len(wins)), GIT_TERMINAL_PROMPT='0')
    return env


def _top(directory: str) -> str:
    at = directory
    while True:
        if os.path.exists(os.path.join(at, '.git')):
            return at
        if os.path.dirname(at) == at:
            return directory
        at = os.path.dirname(at)


def as_place(word: str, windows: bool = os.name == 'nt') -> str:
    """An address, as in `https://…` or `git@host:…`, is no place on Windows, where no name has a colon or a question mark. Elsewhere it
    can be the name of a folder."""
    return re.sub(r'[:?]', '_', word) if windows and re.match(r'[\w+.-]{2,}://|[^/\\:]{2,}:', word) else word


def _local(url: str, directory: str) -> bool:
    if re.match(r'^(file:|[./~\\]|[a-z]:[\\/])', url, re.I):
        return True
    return not re.match(r'^[\w+.-]+://|^[^/\\]+:', url) and os.path.exists(_at(directory, url))


def git_place(command: str, cwd: Optional[str] = None) -> Optional[str]:
    """Why this git command must ask first because of the place it works in, or None. It has passed git_risk()."""
    words = shell_words(command)
    if words is None:
        return 'this git command does not close its quotes'
    directory, unclear, sub, rest = _parts(words[1:], cwd or os.getcwd())
    if unclear:
        return 'the shell would fill in where this git command works'
    if not sub or sub in _READS:
        return None
    root = _top(directory)
    if sub not in ('clone', 'init') and (is_protected_file(root) or holds_protected(root)):
        return f'git {sub} would write where {_OWN} are'

    if sub in ('clone', 'init', 'worktree'):
        # These write to a place they are given. Which word that is depends on the options, so each may be it.
        given = [w for w in rest if not w.startswith('-')]
        # Without one, it is the folder it works in. An option may have taken the word that looks like it.
        here = sub != 'worktree' and (len(given) < len(rest) or len(given) < (2 if sub == 'clone' else 1))
        for word in given + (['.'] if here else []):
            if _filled(word):
                return f'the shell would fill in where git {sub} writes'
            at = _at(directory, as_place(word))
            if in_git_folder(at):
                return f"git {sub} would write inside a repository's own .git folder"
            if is_protected_file(at) or (sub == 'init' and holds_protected(at)):
                return f'git {sub} would write where {_OWN} are'
    if sub == 'apply' and any(len(w) > 4 and '--unsafe-paths'.startswith(w) for w in rest):
        return 'git apply could write outside its repository'
    if sub == 'add' and any(w.startswith('--ch') for w in rest):
        return 'git add would make a file a program'

    # What the repository itself starts: its hooks, when they lie among its files, and those of a repository on this disk.
    try:
        found = subprocess.run(
            ['git', '-C', directory, 'config', '--null', '--get-regexp',
             r'^(core\.hookspath|remote\..*\.(url|pushurl)|url\..*)$'],
            capture_output=True, text=True, timeout=10, env=git_env())
        failed = found.returncode not in (0, 1)
    except (OSError, subprocess.SubprocessError):
        failed = True
    if failed:
        return "this repository's settings cannot be read" if os.path.exists(directory) else None
    for row in filter(None, found.stdout.split('\0')):
        key, _, value = row.partition('\n')
        if key == 'core.hookspath' and value:
            at = _at(root, value)
            if at.startswith(root.rstrip(os.sep) + os.sep) and not in_git_folder(at):
                return f"git {sub} starts hooks kept among this repository's files"
        elif sub == 'push' and (_local(value, directory) or (key.startswith('url.') and _local(key[4:], directory))):
            return 'git push starts the hooks of a repository on this machine'
    if sub == 'push' and any(not w.startswith('-') and (_filled(w) or _local(w, directory)) for w in rest):
        return 'git push starts the hooks of a repository on this machine'
    return None
