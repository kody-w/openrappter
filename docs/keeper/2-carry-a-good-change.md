# 2. Carry a good change

A change that helps one AI is tried on the others, and kept only where it wins.

## What a change is
One short instruction, in a small file: a name, one plain line saying what it does, and the text.

```json
{"name": "cite-sources", "what": "Say where each fact came from", "text": "When you state a fact, name the file or page it came from."}
```

## Where it goes on each AI
| AI | Its home for the change |
|----|-------------------------|
| Claude Code | `.claude/skills/<name>/SKILL.md` |
| Codex | `.codex/skills/<name>/SKILL.md` |
| Copilot | `.copilot/skills/<name>/SKILL.md` |
| Brainstem | a marked note added to the end of `.brainstem/soul.md` (the grail is never touched) |

## How it is tried
1. Save an exact Undo (the file's old bytes, or "it was not there").
2. Put the change in.
3. Run the trial: your real questions are replayed and scored (wins of total).
4. Wins more than half: keep it. Otherwise undo it at once.

The trial is a small seam (`src/keeper/trial.py`: change, target, home -> wins of total). The real one comes from
the replay and shadow twin work (branch `replay-twin`). Until then a fixed stand-in answers, so the scores in the
proofs below are stand-in scores, not real ones.

## Safety
Writes go only into a throwaway home under the temp folder. The real home, and any folder outside temp, is refused
before anything is written.

## Proofs (2026-12-06)
- Tests: 10 of 10 pass on the Mac (Python 3.15) and 10 of 10 on Windows (Python 3.11).
- Undo is exact: 4 of 4 AIs come back byte for byte (test `test_undo_is_exact`).
- Kept only where it wins: with stand-in scores 8, 5, 7, 2 of 10, it stayed on 2 of 4 (Claude Code, Copilot);
  Codex's folders were removed and the Brainstem soul came back byte for byte.
- Real home refused: 1 of 1 tries (`PermissionError: refusing the real home`); `~/.claude/skills` has 0 new entries.
