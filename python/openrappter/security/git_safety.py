"""git can start other programs: through settings given on the command line (``-c alias.x=!cmd``), settings it stores,
some subcommands, and some options. Those ask first. Everyday use (status, diff, add, commit, push) does not.

Keep in step with typescript/src/security/git-safety.ts."""

import os
import re
import sys
from typing import List, Optional

_PLAIN = {'--no-pager', '-P', '--no-optional-locks', '--literal-pathspecs', '--version', '--help', '-h', '-v'}
# An unknown subcommand may be an alias, and an alias may be any program.
_KNOWN = {
    'add', 'am', 'apply', 'archive', 'blame', 'branch', 'cat-file', 'check-ignore', 'checkout', 'cherry-pick', 'clean',
    'clone', 'commit', 'config', 'describe', 'diff', 'fetch', 'for-each-ref', 'fsck', 'gc', 'grep', 'help', 'init', 'log',
    'ls-files', 'ls-remote', 'ls-tree', 'merge', 'merge-base', 'mv', 'pull', 'push', 'rebase', 'reflog', 'remote', 'reset',
    'restore', 'rev-list', 'rev-parse', 'revert', 'rm', 'shortlog', 'show', 'show-ref', 'stash', 'status', 'switch', 'tag',
    'version', 'worktree',
}
# Options that name a program or a file to write. git takes any shortening of a long option.
_LONG = (
    '--output', '--exec', '--exec-path', '--ext-diff', '--textconv', '--upload-pack', '--receive-pack',
    '--open-files-in-pager', '--config', '--config-env', '--template', '--strategy', '--gpg-sign', '--edit-description',
    '--interactive', '--separate-git-dir',
)
_SHORT = {
    'archive': r'^-[a-zA-Z]*o', 'clone': r'^-[a-zA-Z]*[cu]', 'commit': r'^-[a-zA-Z]*S', 'diff': r'^-O',
    'grep': r'^-[a-zA-Z]*O', 'init': r'^-', 'pull': r'^-[a-zA-Z]*s', 'merge': r'^-[a-zA-Z]*s', 'rebase': r'^-[a-zA-Z]*[xis]',
}
_READS = {'--get', '--get-all', '--get-regexp', '--list', '-l', 'get', 'list'}
_SCOPES = {'--global', '--local', '--system', '--worktree'}


def shell_words(command: str, windows: bool = sys.platform == 'win32') -> Optional[List[str]]:
    """The words a shell makes of a command, or None when it does not close its quotes. A git command that need not ask
    is run from these very words, without a shell: a shell would first turn a ``*`` into file names, and a file can be
    called --upload-pack=anything. git understands ``*`` in a path itself."""
    words, word, quote, i = [], None, '', 0
    while i < len(command):
        c = command[i]
        if quote:
            if c == quote:
                quote = ''
            elif c == '\\' and quote == '"' and not windows and command[i + 1:i + 2] in ('"', '\\', '$', '`'):
                i += 1
                word += command[i]
            else:
                word += c
        elif c == '"' or (c == "'" and not windows):
            quote, word = c, word or ''
        elif c.isspace():
            if word is not None:
                words.append(word)
            word = None
        elif c == '~' and word is None and not windows and re.match(r'[/\s]|$', command[i + 1:]):
            word = os.path.expanduser('~')
        elif (c == '\\' and not windows) or (c == '^' and windows):
            i += 1
            word = (word or '') + command[i:i + 1]
        else:
            word = (word or '') + c
        i += 1
    if quote:
        return None
    return words if word is None else words + [word]


def git_risk(command: str) -> Optional[str]:
    """Why this git command must ask first, or None when it starts nothing but git."""
    if re.search(r'\$|\{[^}]*(,|\.\.)', command):
        return 'the shell would fill in part of this git command'
    words = shell_words(command)
    if words is None:
        return 'this git command does not close its quotes'
    if words[:1] != ['git']:
        return "this sets something in git's surroundings, or names another git"
    words = words[1:]
    while words and words[0].startswith('-'):
        option = words.pop(0)
        if option == '-C':
            words = words[1:]
        elif option not in _PLAIN:
            return f"git option {option.split('=')[0]} can start another program"
    if not words:
        return None
    sub, rest = words[0], words[1:]
    if sub not in _KNOWN:
        return f'git {sub} may start another program'
    if sub == 'config':
        first = next((w for w in rest if w not in _SCOPES), '')
        return None if first in _READS else 'git config changes what git starts'
    if any(re.match(r'^[\w-]+::', w) for w in rest):
        return 'this git address starts another program'
    for word in rest:
        if word == '--':
            break
        name = word.split('=')[0]
        risky = (len(name) > 3 and any(o.startswith(name) for o in _LONG)) if name.startswith('--') else (
            sub in _SHORT and re.match(_SHORT[sub], word))
        if risky:
            return f'git {sub} {name} can start another program or write a file'
    return None
