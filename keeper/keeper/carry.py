"""Layer 2: carry a good change to every AI, keep it only where it wins.

A change is one portable instruction snippet. Each target has its own home for it. Writes go ONLY into a
fake temp HOME; every apply saves an exact Undo first.
"""
from __future__ import annotations

import base64
import json
import os
import re
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

from .trial import Score, Trial


@dataclass(frozen=True)
class Change:
    name: str          # short slug, e.g. "cite-sources"
    what: str          # one plain line: what it does
    text: str          # the instruction itself

    def __post_init__(self):
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}", self.name):
            raise ValueError(f"bad change name: {self.name!r}")

    @staticmethod
    def load(path: str) -> "Change":
        d = json.loads(Path(path).read_text())
        return Change(d["name"], d["what"], d["text"])


def _skill_md(c: Change) -> str:
    return f"---\nname: {c.name}\ndescription: {c.what}\n---\n\n{c.text.rstrip()}\n"


def _soul_block(c: Change) -> str:
    return f"\n<!-- keeper:{c.name} -->\n## {c.what}\n{c.text.rstrip()}\n<!-- /keeper:{c.name} -->\n"


# target -> (file path inside HOME, how the new content is made from (change, old text))
TARGETS = {
    "claude-code": (lambda c: f".claude/skills/{c.name}/SKILL.md", lambda c, old: _skill_md(c)),
    "codex":       (lambda c: f".codex/skills/{c.name}/SKILL.md",  lambda c, old: _skill_md(c)),
    "copilot":     (lambda c: f".copilot/skills/{c.name}/SKILL.md", lambda c, old: _skill_md(c)),
    "brainstem":   (lambda c: ".brainstem/soul.md",                lambda c, old: (old or "") + _soul_block(c)),
}


def _real_home() -> Path:
    return Path(os.path.expanduser("~")).resolve()


def guard_home(home: str) -> Path:
    """Refuse anything that is not a throwaway HOME under the temp folder."""
    h = Path(home).resolve()
    tmp = Path(tempfile.gettempdir()).resolve()
    real = _real_home()
    if h == real or real.is_relative_to(h):
        raise PermissionError(f"refusing the real home: {h}")
    if not (h.is_relative_to(tmp) or h.is_relative_to(Path("/private/tmp")) or h.is_relative_to(Path("/tmp"))):
        raise PermissionError(f"refusing a home outside the temp folder: {h}")
    return h


def apply(change: Change, target: str, home: str) -> Path:
    """Write the change into one target. The Undo file is written before anything else."""
    h = guard_home(home)
    rel, make = TARGETS[target]
    path = h / rel(change)
    existed = path.exists()
    old = path.read_bytes() if existed else None
    undo_dir = h / ".openrappter-keeper" / "undo"
    undo_dir.mkdir(parents=True, exist_ok=True)
    undo = undo_dir / f"{int(time.time()*1000)}-{target}-{change.name}.json"
    undo.write_text(json.dumps({
        "change": change.name, "target": target, "path": str(path), "existed": existed,
        "before_b64": base64.b64encode(old).decode() if old is not None else None,
        "made_dirs": [str(p) for p in reversed(path.parents) if p.is_relative_to(h) and p != h and not p.exists()],
    }))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(make(change, old.decode() if old is not None else None))
    return undo


def undo(undo_file: Path) -> None:
    d = json.loads(Path(undo_file).read_text())
    path = Path(d["path"])
    guard_home(str(Path(undo_file).parents[2]))
    if d["existed"]:
        path.write_bytes(base64.b64decode(d["before_b64"]))
    else:
        path.unlink(missing_ok=True)
        for p in reversed(d["made_dirs"]):
            try:
                Path(p).rmdir()
            except OSError:
                pass
    Path(undo_file).unlink()


@dataclass
class Outcome:
    target: str
    score: Score
    kept: bool
    undo_file: str | None = None


@dataclass
class CarryResult:
    change: str
    outcomes: list[Outcome] = field(default_factory=list)

    def summary(self) -> str:
        kept = [o.target for o in self.outcomes if o.kept]
        return f"{self.change}: kept on {len(kept)} of {len(self.outcomes)} ({', '.join(kept) or 'none'})"


def carry(change: Change, home: str, trial: Trial, targets: list[str] | None = None) -> CarryResult:
    """Try the change on each target; keep it only where it wins, else undo it at once."""
    res = CarryResult(change.name)
    for t in targets or list(TARGETS):
        u = apply(change, t, home)
        s = trial.run(change, t, home)
        if s.beats_floor():
            res.outcomes.append(Outcome(t, s, True, str(u)))
        else:
            undo(u)
            res.outcomes.append(Outcome(t, s, False))
    return res
