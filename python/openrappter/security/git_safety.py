"""git can start other programs: through settings given on the command line (``-c alias.x=!cmd``), settings it stores,
some subcommands, and some options. Those ask first. Everyday use (status, diff, add, commit, push) does not.

Keep in step with typescript/src/security/git-safety.ts."""

import re
from typing import Optional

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


def git_risk(command: str) -> Optional[str]:
    """Why this git command must ask first, or None when it starts nothing but git."""
    # Quotes, backslashes and (on Windows) carets only hide a word from this check; the shell takes them off.
    if re.search(r'\$|\{[^}]*(,|\.\.)', command):
        return 'the shell would fill in part of this git command'
    words = re.sub(r"['\"\\^]", '', command).split()[1:]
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
