# ADR 0002: Ensure, then heal

- Status: accepted (2026-12-14). Supersedes the earlier "works without the keeper" degrade path.
- Context: LAYERS.md rule 3. OpenRappter requires RarKeeper and the Brainstem.
- Decision: before starting, and every 30 s while running (`stack::keep_in_step`), OpenRappter checks both layers. When
  one is down it shows exactly one plain line ("Your Brainstem isn't running" / "Your keeper isn't running"), asks the
  keeper to heal (`rar-keeper brainstem ensure`, `rar-keeper service start`) and carries on. It never starts or repairs
  a lower layer itself, never crashes, and never waits when there is nothing to heal with.
- Consequences: `stack.json` holds the current line for the face; `openrappter stack` exits 3 while a line is shown.
