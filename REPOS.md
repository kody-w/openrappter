# Repo map — the RAPP stack ("Your AI lives on.")
Each product is its own repo, with its own releases, CI and changelog. Dependencies point down only (see LAYERS.md).
Work on one product at a time, in its own repo. A change that crosses a boundary goes through that boundary's contract.

## Product repos (one per layer)
| Layer | Product | Repo | Visibility | Owns | Publishes (contract) | Depends on | Who changes it |
|---|---|---|---|---|---|---|---|
| L0 | **RAPP**, the standard | kody-w/RAPP | public | the agent.py contract, the `rapp-agent/1.0` manifest, the `rapp-registry` format | RAPP spec | nothing | its maintainers (never edited from this stack) |
| L1 | **Brainstem**, the engine | kody-w/rapp-installer | public | Brainstem server, installer, chat and agents runtime | Brainstem HTTP API + `agents/` folder | RAPP | its maintainers (built around, never edited from this stack) |
| L2 | **RarKeeper**, the keeper | kody-w/rar-keeper | public | files every agent, runs the Brainstem, carry, MCP | `contracts/rar-keeper.v1.json`, `needs` queue | Brainstem, RAPP | rar-keeper lane |
| L3 | **OpenRappter**, the face | kody-w/openrappter | public | app, chat, cards, beside your other AIs, product installer, `bundle.lock` | `openrappter-mcp.v1.json` | RarKeeper, Brainstem, RAPP | openrappter lane |

## Your AI = your RAR
Each person's RAR **is** their AI: soul, agents and memory, in RAPP files they own. The default AI is a **rappter**, which OpenRappter seeds (default soul plus starter agents) into a new user's RAR; hence the name. RarKeeper keeps any RAR whole and carries it without knowing what kind of AI it is. Brainstem runs it.

| What | Repo | Visibility | Role |
|---|---|---|---|
| Public registry | kody-w/RAR | public | Open agent registry and the new-RAR template. Built to RAPP, filled and watched by RarKeeper. |
| Someone's own AI (their rappter) | their own repo or folder | private, theirs | Their agents and adopted orphans, filed by RarKeeper (by draft PR when it is a repo) |
| A new user's AI (a rappter by default) | `~/.rar-keeper/home-rar` → their own private repo (optional) | theirs | Created by RarKeeper and moved by `carry` |

## Not part of the product
Other projects that share the RAPP name are not layers of this stack, and no product repo depends on anything outside
the table above.

## How to work on one product alone
1. Open only that product's repo. Read its LAYERS.md, PRODUCT.md and BRAND.md.
2. Run its standalone CI job: an empty HOME with only the layers below it (recorded fakes or the pinned real ones).
3. Need something from a layer below? Use its published contract. If the contract lacks it, open an issue on that layer's repo. Never patch it from above.
4. Release on your own schedule. Only the top layer's `bundle.lock` decides which versions ship together, after the bundle end-to-end test passes.
