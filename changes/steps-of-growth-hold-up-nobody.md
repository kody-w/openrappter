### Fixed

- **The gateway goes on answering while the builder looks for a step of growth.** With `--grow` on and nothing broken, a
  resting pass read each file in `growth/` with a git of its own and let nothing else run meanwhile. On a busy machine that
  can add up to seconds in which the other members get no answer.
