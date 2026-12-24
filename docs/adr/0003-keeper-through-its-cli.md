# ADR 0003: RarKeeper only through its `--json` CLI

- Status: accepted (2026-12-14)
- Decision: `src/keeper.rs` is the one client of RarKeeper. It runs the `rar-keeper` program with `--json` and checks
  every envelope against `rar-keeper/1` (schema, command, ok, exit, data). OpenRappter never reads `~/.rar-keeper`.
  The keeper's `needs` queue becomes decision cards (source `keeper`), which only the person (or an AI answering for
  them) settles; each press goes back with `rar-keeper decide`.
- Consequences: consumer tests run against `fakes/fake_rar_keeper.py`, which replays envelopes recorded from the real
  program, including `deck-list`, `deck-use` and `summon`. `tests/keeper_contract.rs` checks every invocation against
  the contract's commands and arguments, reads each recording into what the person sees, and fails if the fake drifts
  from the recorded shapes.
