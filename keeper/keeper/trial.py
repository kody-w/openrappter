"""The trial seam: candidate change -> run on a target -> score.

TwinTrial (below) is the real trial from layers 1 and 3. StubTrial stays for tests.
Anything with `run(change, target, home) -> Score` works.
"""
from __future__ import annotations

import hashlib
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class Score:
    wins: int      # real questions the changed setup answered better
    total: int     # real questions replayed

    def beats_floor(self) -> bool:
        """Kept only when it wins more than half (plain setup is the floor)."""
        return self.total > 0 and self.wins * 2 > self.total


class Trial(Protocol):
    def run(self, change, target: str, home: str) -> Score: ...


class StubTrial:
    """Deterministic stand-in. `fixed` maps target -> (wins, total); else a stable hash decides."""

    def __init__(self, fixed: dict[str, tuple[int, int]] | None = None, total: int = 10):
        self.fixed = fixed or {}
        self.total = total
        self.calls: list[tuple[str, str]] = []

    def run(self, change, target: str, home: str) -> Score:
        self.calls.append((change.name, target))
        if target in self.fixed:
            return Score(*self.fixed[target])
        h = int(hashlib.sha256(f"{change.name}:{target}".encode()).hexdigest(), 16)
        return Score(h % (self.total + 1), self.total)


class TwinTrial:
    """The real trial (layers 1 and 3): replay your own past questions on two throwaway Brainstem copies, one plain and
    one with the change in its soul, and count the questions the changed copy won.

    Only the `brainstem` target can be replayed this way; other targets score 0 of 0, so carry never keeps them
    on this trial's word (they are undone at once). The real Brainstem is never chatted with; the copies live in a temp
    folder on free ports and are removed after. `replay_set` is a frozen set from `keeper freeze`.
    """

    REPLAYABLE = {"brainstem"}

    def __init__(self, replay_set: dict, src: str, out: str, ai: str = "claude -p --model haiku",
                 real_url: str | None = None, runner=None, python: str | None = None):
        self.replay_set, self.src, self.out, self.ai, self.real_url = replay_set, src, out, ai, real_url
        self.runner, self.python = runner, python  # runner for tests; defaults to twin.run
        self.runs: list[dict] = []

    def run(self, change, target: str, home: str) -> Score:
        if target not in self.REPLAYABLE:
            return Score(0, 0)
        from . import twin
        run = self.runner or twin.run
        import os
        out = os.path.join(self.out, f"{change.name}-{target}")
        ev = run(self.replay_set, self.src, {"kind": "soul", "text": change.text}, out, ai=self.ai,
                 real_url=self.real_url, **({"python": self.python} if self.python else {}))
        self.runs.append({"target": target, "evidence": out, "verdict": ev.get("verdict")})
        v = ev.get("verdict") or {}
        if ev.get("safe_mode"):
            return Score(0, v.get("of", 0))
        return Score(v.get("wins", 0), v.get("of", 0))
