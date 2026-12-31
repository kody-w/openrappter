# The layer contract

Three layers, each a product of its own. **Each layer builds on the layers below it and never on the one above.**
A layer plus the layers under it is a complete, working product, the way the Brainstem alone already is.

```
  L3  OpenRappter   the face: app, chat, cards, beside your other AIs     requires L2 + L1 + L0 (ensures them)
  L2  RarKeeper     the keeper: files agents, runs the Brainstem, MCP     requires L1 + L0 (ensures them)
  L1  Brainstem     the engine (Grail, rapp-installer): chat + agents      requires L0; never patched
  L0  RAPP          the standard: agent.py contract, rapp-agent manifest,
                    RAR registry format                                   requires nothing
```

## Rules (each one is enforced by a check in CI)
1. **Down only.** A layer depends on the layers below it and uses them fully, through their published interfaces. It never calls,
   imports, installs or names the layer above.
   *Gate:* a dependency lint greps each layer's source for upper-layer names, paths and ports. L1 must never mention
   OpenRappter. L0 is never edited at all.
2. **Complete without the layers above.** Each layer, together with the layers below it, installs, runs, updates, tests
   and uninstalls with nothing above present: Brainstem alone; RarKeeper and Brainstem; the full stack.
   *Gate:* a standalone CI job runs each layer in an empty HOME with only the layers below it, using the real ones in the
   integration job and recorded fakes in the unit job.
3. **Ensure, then heal.** A layer installs or repairs the layers it requires (`ensure`) before it starts. If a lower
   layer goes down while running, the upper layer shows one plain status line, asks the lower layer's `ensure` to heal
   it, and recovers by itself. It never crashes and never works around the lower layer by reimplementing it.
   *Gate:* "lower layer down" tests stop the lower layer mid-run and check the status line, the heal and the recovery.
4. **Published, versioned contracts.** Every boundary is a written, versioned interface:
   - `L0 → up`: Brainstem HTTP (`/health`, `/chat`, `/agents`) plus the `agents/` folder, its documented extension
     point. This is described, never changed: `contracts/brainstem-api.v1.md`.
   - `L1 → up`: `rar-keeper --json` output schemas, exit codes and MCP tool schemas: `contracts/rar-keeper.v1.json`.
   - `L2 → others`: OpenRappter's MCP server for other AIs: `contracts/openrappter-mcp.v1.json` (in its repo).

   Breaking a contract means bumping its major version, with the old one kept working for one release.
   *Gate:* contract tests. The provider proves it matches its schema, and each consumer runs against a recorded fake
   of the provider.
5. **Declared needs.** Each layer declares the ranges it supports, for example `requires: { brainstem-api: ">=1 <2" }`,
   and checks them at start-up with a clear message, never a crash.
6. **Own your state.** Each layer writes only its own folders (`~/.brainstem`, `~/.rar-keeper`, `~/.openrappter`).
   Touching another layer's things goes through that layer's interface. The one listed exception is L1 dropping agent
   files into L0's `agents/` folder and supervising L0's process; both are L0's documented extension points.
7. **Failure stays put.** If an upper layer crashes or is uninstalled, the lower layers keep running.
   *Gate:* a CI test kills or uninstalls L2 and checks that L1 and L0 stay healthy; it then removes L1 and checks that L0 stays healthy.
8. **Install from the top, never from below.** The product installer belongs to the top layer. OpenRappter's
   installer ensures L1, and L1 ensures L0. A lower layer never installs an upper one. `bundle.lock` lives with
   OpenRappter and pins only combinations that passed the bundle end-to-end test.
9. **Separate repos, releases and changelogs.** There is no shared code library across layers. A shared need goes into
   a contract, not a common crate.

10. **Your AI lives on.** The user's soul, agents, memory and RARs live in open RAPP formats they own. Removing any layer or AI tool loses nothing. *Gate:* the carry test (build an AI, remove everything, restore on a clean machine from the RAR alone, then check the same answers).

## Definition of done for any change
- The layer's own tests pass.
- Its standalone job passes.
- The contract tests on both sides of every boundary it touches pass.
- The dependency lint is clean.
- The bundle end-to-end test passes before `bundle.lock` moves.
