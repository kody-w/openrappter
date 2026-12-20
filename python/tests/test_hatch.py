import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest


AGENT = Path(__file__).resolve().parents[2] / "organs/hatch/hatch_agent.py"


@pytest.mark.skipif(os.name == "nt", reason="Uses a POSIX openssl stub")
def test_hatch_invitation_contains_only_public_data(tmp_path):
    openssl = tmp_path / "openssl"
    openssl.write_text("#!/bin/sh\necho private > device.key\necho public > device.pem\n")
    openssl.chmod(0o700)
    env = {"HOME": str(tmp_path), "OPENRAPPTER_HOME": str(tmp_path), "PATH": str(tmp_path)}

    def hatch(*args):
        return subprocess.run([sys.executable, AGENT, *args], env=env, cwd=tmp_path,
                              check=True, capture_output=True, text=True).stdout

    hatch("init", "--", "desk.local")
    invitation = tmp_path / "desk.json"
    output = hatch("invite", "--", invitation)
    data = json.loads(invitation.read_text())
    assert data["host"] == "desk.local"
    assert data["cert"] == "public\n"
    assert "private" not in invitation.read_text() + output
    assert hashlib.sha256(invitation.read_bytes()).hexdigest()[:24] in output
