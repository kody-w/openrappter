"""What decides who may do what here: approval cards and their answers, settings, sign-ins, who is paired, and the
agents this copy loads and runs. An assistant's file tool that could write these could say yes to its own request.

Keep in step with typescript/src/security/protected-files.ts."""

import os
import sys
from pathlib import Path

from openrappter import home_dir

_GUARDED = (
    'needs', 'config.json', 'credentials', 'credentials.json', '.env', 'auth-profiles.json', 'peers.json', 'peer-id',
    'pairing.json', 'lan-tls.json', 'lan', 'leases', 'update', 'build', 'findings', 'agents',
)


def _real(path) -> str:
    # realpath follows links, also when the file itself does not exist yet.
    text = os.path.realpath(os.path.expanduser(str(path)))
    return text.lower() if sys.platform in ('win32', 'darwin') else text


def is_protected_file(path) -> bool:
    """Whether a file is one an assistant's file tool must not write."""
    at = _real(path)
    places = [home_dir() / name for name in _GUARDED]
    if os.getenv('OPENRAPPTER_NEEDS_DIR'):
        places.append(Path(os.environ['OPENRAPPTER_NEEDS_DIR']))
    return any(at == root or at.startswith(root + os.sep) for root in map(_real, places))
