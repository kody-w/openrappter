# 3. Run the Brainstem installer headless; update within the Brainstem's own distribution
Status: accepted (supersedes an earlier pseudo-terminal approach, which was never released)

**Context.** The official installer asks no questions (`read_input` is defined but never called; its own CI installs
headless). It ends by running the Brainstem in the foreground. Some people's Brainstem comes from another distribution
of the same kernel, at a different version.
**Decision.** Run the pinned installer unmodified with no terminal and `--version brainstem-vX.Y.Z`; return once
`/health` answers and supervise from there. For updates, read the checkout's `origin` and `VERSION` and move only to that
distribution's newest `brainstem-v*` tag that is newer than what's installed and not retracted. Never `main`, never a
downgrade, never re-point a Brainstem to another distribution.
**Consequences.** No pty code. A person's existing Brainstem is never replaced by a different one.
