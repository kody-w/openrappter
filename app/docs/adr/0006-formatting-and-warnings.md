# ADR 0006: Formatting and warnings are ratcheted, not reformatted

- Status: accepted (2026-12-14)
- Context: the codebase predates the engineering standard and keeps a deliberate long-line style; running `rustfmt`
  over it would rewrite every file and bury real changes.
- Decision: the build + lint gate fails on any *new* compiler or clippy warning (`scripts/warn_ratchet.py` against the
  committed count in `scripts/warn_baseline.txt`), and lowering the count is always welcome. `rustfmt` is not enforced
  repo-wide.
