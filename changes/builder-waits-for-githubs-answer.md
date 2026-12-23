### Fixed

- **The builder no longer throws a finished repair away because GitHub has not answered yet.** Right after main has moved, GitHub says "unknown" when it is asked whether a pull request fits. The builder took that for "the conflict is gone": a repair that had settled it was dropped as "changed hands", or not started. It now asks again for a short while, and a repair that settles a conflict is kept when there is still no answer.
