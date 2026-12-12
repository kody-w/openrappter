# Improve: the frame-level improvement loop

OpenRappter improves a whole Brainstem by itself. You don't need an outside coordinator, and none of it needs a network unless you pick a model.

A **frame** is one whole Brainstem: its `agents/`, `config.json` and static `data/`. Every frame is frozen: it is content-hashed (its id is that hash) and made read-only. Each **generation**:

1. Mutates the whole parent frame into child frames. The proposer (`local` by default, or an allowed model) fills only the bounded slots in `policy.json`. `improve.py` validates them, refuses pinned slots and renders and freezes each child.
2. **Micro first:** a child must beat the parent on the micro (smoke) tier before it touches the full tier. Then the loop runs the children side by side against the parent on **locked data** (`tasks.json`, frozen at `init`). It runs the smoke tier first and then the full tier, with repeats and a replay cache keyed by frame id. Planted-lie probes are tasks whose claim is false, such as an exit code of 0 when no tests ran, or every test skipped. An **A/A** rerun of the parent sets the noise floor, and a paired **bootstrap CI** gives each child's delta.
3. Gates the promotion. A child passes only if all of these hold:
   - the CI's lower bound is above the noise floor
   - it adds 0 new false accepts
   - every verdict carries an executed receipt (argv, exit code and output hash)
   - the model is on the allowlist
   - the child frame's own tests pass
   - the locked genesis rails (`test_lock.py`) are green
4. Lands the winner as the next parent, under a hold, and keeps the lineage. If a change is public or risky, the loop waits for an **owner approval card** instead.
5. Logs the decision to `decisions.jsonl` and writes `report.html`. A generation that stops partway resumes where it stopped.

```
openrappter --improve run [--generations N] [--model claude-opus-5.5|gemini-4-neon] [--live] [--public]
openrappter --improve status | approve CARD | reject CARD | rollback
openrappter --improve schedule --every 6h     # then `--improve tick` (for example from launchd) runs one when it is due
```

The Pack view shows a pending card with Approve and Reject buttons. `/improve` serves the lineage report.
State is kept in `~/.openrappter/synapse/improve/`. To start from your own Brainstem instead of the starter frame, run `packs/improve/improve.py init --from DIR`.

## BasicFrame: the base class

`basic_frame.py` is the smallest frame that can run, prove, mutate and select. Frames extend it the way agents extend
BasicAgent:

- `SLOTS` is the only part the model may change.
- `TASKS` is the locked data, with a planted-lie probe.
- `build()` is the model slot.
- `execute()`, `run()` and `score()` are the deterministic rails. They are sandboxed (`python -I`, a scratch folder, a bare environment) and every result carries a receipt.
- `mutate()` and `generation()` make whole-frame children and pick a winner: the A/A noise floor must be beaten and the winner must have 0 false accepts.

`basic_frame.py` is the locked genesis base. Its bytes must match `genesis/LOCK.json`, and the rails in `test_lock.py` must
stay green; the loop's gate runs them for every promotion. The rails judge only by a secret nonce that goes to the
harness over stdin and is printed only after the test passes, so a model or test that prints PASS, or exits early with
0, can't fake a pass. The starter frame's verifier uses the same sealed harness. One known gap remains: code running
inside the harness process can still introspect the nonce (see `known_gaps` in `LOCK.json`).
`python3 packs/improve/basic_frame.py --offline` runs one generation with a canned model. Each frozen frame carries a `frame.py`; the starter frame is
`StarterFrame(BasicFrame)`, and the loop runs every task through that subclass's `run()`.

## The built-in rules (`policy.json`)

- **Execute-grounded verifiers only.** Words never count as evidence.
- **`improve.py` owns every deterministic step.** The model only fills bounded slots.
- **Measured claims only.** Every promotion names its delta, its CI and the noise floor.
- **Model allowlist.** Only `claude-opus-5.5`, `gemini-4-neon` or `local` (no model) may fill slots.
- **Holds and rollback.** A promotion lands only under a hold, and `rollback` restores the previous parent.

The bench engine is `builtin-frame-bench/1`. Once the Swapbench engine has proven itself, it plugs in at the same seam. Its proofs are an A/A run, a broken swap that gets caught, and replay that matches live.

The RAR side of this stack (the locked BasicFrame genesis and its rails) is [kody-w/RAR#1873](https://github.com/kody-w/RAR/pull/1873).
