# The layer contract

Four layers, each a product or standard of its own. **Each layer builds on the layers below it and never on the one above.**
A layer plus the layers under it is complete and working, the way RAPP plus the Brainstem already is.

```
  L3+ apps built on RarKeeper (faces)                                    require L2 + L1 + L0 (ensure them)
  ─────────────────────────────────────────────────────────────────────
  L2  RarKeeper     the keeper: files agents, runs the Brainstem, MCP     requires L1 + L0 (ensures them)
  ─────────────────────────────────────────────────────────────────────
  L1  Brainstem     the engine (Grail, rapp-installer): chat + agents      requires L0; never patched
  ─────────────────────────────────────────────────────────────────────
  L0  RAPP          the standard: agent.py contract (BasicAgent, perform),
                    rapp-agent manifest, RAR registry format               requires nothing
```

## Rules (each one is enforced by a check in CI)
1. **Down only.** A layer depends on the layers below it and uses them fully, through their published interfaces. It never calls,
   imports, installs or names the layer above.
   *Gate:* a dependency lint greps each layer's source for upper-layer names, paths and ports. RarKeeper must never mention
   any product built on it, and RAPP and the Brainstem never mention anything above them. L0 and L1 are never edited by us. L0 is never edited at all.
2. **Complete without the layers above.** Each layer, together with the layers below it, installs, runs, updates, tests
   and uninstalls with nothing above present: Brainstem alone; RarKeeper and Brainstem; the full stack.
   *Gate:* a standalone CI job runs each layer in an empty HOME with only the layers below it, using the real ones in the
   integration job and recorded fakes in the unit job.
3. **Ensure, then heal.** A layer installs or repairs the layers it requires (`ensure`) before it starts. If a lower
   layer goes down while running, the upper layer shows one plain status line, asks the lower layer's `ensure` to heal
   it, and recovers by itself. It never crashes and never works around the lower layer by reimplementing it.
   *Gate:* "lower layer down" tests stop the lower layer mid-run and check the status line, the heal and the recovery.
4. **Published, versioned contracts.** Every boundary is a written, versioned interface:
   - `L0 → up`: the RAPP standard (the agent.py contract, the `rapp-agent/1.0` manifest, the `rapp-registry` format). It is described
     in `contracts/rapp.v1.md`, never changed here. Every agent RarKeeper files must satisfy it.
   - `L1 → up`: Brainstem HTTP (`/health`, `/chat`, `/agents`) plus the `agents/` folder, its documented extension
     point. This is described, never changed: `contracts/brainstem-api.v1.md`.
   - `L2 → up`: `rar-keeper --json` output schemas, exit codes and MCP tool schemas: `contracts/rar-keeper.v1.json`.
   - `L3 → others`: each app above publishes its own contracts in its own repo.

   Breaking a contract means bumping its major version, with the old one kept working for one release.
   *Gate:* contract tests. The provider proves it matches its schema, and each consumer runs against a recorded fake
   of the provider.
5. **Declared needs.** Each layer declares the ranges it supports, for example `requires: { brainstem-api: ">=1 <2" }`,
   and checks them at start-up with a clear message, never a crash.
6. **Own your state.** Each layer writes only its own folders (`~/.brainstem`, `~/.rar-keeper`, the top app's own folder).
   Touching another layer's things goes through that layer's interface. The one listed exception is RarKeeper dropping RAPP-conformant agent
   files into the Brainstem's `agents/` folder and supervising the Brainstem's process; both are the Brainstem's documented extension points.
7. **Failure stays put.** If an upper layer crashes or is uninstalled, the lower layers keep running.
   *Gate:* a CI test removes RarKeeper and checks that the Brainstem stays healthy. Apps above run the same test against their own removal.
8. **Install from the top, never from below.** The product installer belongs to the top layer. It ensures RarKeeper, which ensures the Brainstem, which is built to RAPP.
   A lower layer never installs an upper one. A bundle lock, if any, lives with the top layer.
9. **Separate repos, releases and changelogs.** There is no shared code library across layers. A shared need goes into
   a contract, not a common crate.

10. **Your AI lives on.** Everything that makes up the user's AI (soul, agents, memory, RARs) is kept in open
   RAPP formats in places the user owns. No layer may hold any of it in a private format or only inside itself.
   Removing any layer, or any AI tool beside it, loses nothing. Swapping a model or a tool changes nothing about who the AI is.
   *Gate:* a "carry" test builds an AI on one clean machine (soul, 3 agents, memory, a RAR) and removes every app and
   tool. It then restores on a second clean machine from the user's RAR alone and checks that the same agents and the same
   memory give the same answers.

## Definition of done for any change
- The layer's own tests pass.
- Its standalone job passes.
- The contract tests on both sides of every boundary it touches pass.
- The dependency lint is clean.
- The bundle end-to-end test passes before `bundle.lock` moves.
