"""Workflows run only code this repository chose."""

import re
from pathlib import Path

WORKFLOWS = Path(__file__).parents[2] / ".github" / "workflows"


def test_actions_from_outside_github_are_pinned_to_a_commit():
    """A tag can be moved to other code by whoever holds it, and these run with the rights to publish a release."""
    used = [(path.name, name) for path in sorted(WORKFLOWS.glob("*.y*ml"))
            for name in re.findall(r"""^\s*(?:-\s*)?uses:\s*["']?([^\s"'#]+)""", path.read_text(encoding="utf-8"), re.M)]
    assert any("actions/checkout@" in name for _, name in used)
    loose = [(file, name) for file, name in used
             if not name.startswith(("./", "actions/", "github/")) and not re.search(r"@[0-9a-f]{40}$", name)]
    assert loose == []
