# The RAPP stack: full build-out ("Your AI lives on.")

**What we're building:** each person's AI is their **RAR**, a collection of **RAR cards** (agents) plus a soul and
memory, in open files they own. By default it is a **rappter**. It runs on **Brainstem**, is kept whole and carried by
**RarKeeper**, and lives in **OpenRappter**, beside whatever other AIs the person uses.

```
L3 OpenRappter   the rappter · card table · decision cards · install · bundle.lock · stack e2e
   │ requires + ensures
L2 RarKeeper     file · cards & decks · summon · steward Brainstem · connect · carry · MCP
   │ requires + ensures
L1 Brainstem     runs agents (bare .py) · chat · memory          ← pinned, never edited
   │ built on
L0 RAPP / RAR    agent.py · manifest · registry · .py.card · deck · seed   ← pinned, never edited
```

## A. How it's structured for production
| Concern | Where it lives | Rule |
|---|---|---|
| Product code | one repo per layer | Each ships, tests and versions on its own (ENGINEERING.md §1). |
| Boundaries | `contracts/` in the provider repo | Semver, with conformance tests on both sides (§2). |
| What ships together | `openrappter/bundle.lock` | Only the top layer pins the set, after the stack end-to-end tests pass. |
| Stack-wide tests | `openrappter/scripts/stack-e2e.sh` (+ `.ps1`) | Only the top layer may name every layer, so stack tests live there. |
| Upstream we don't edit (L0, L1) | pinned commit, plus a nightly drift watch in L2 | We never patch them. Asks go upstream as issues. |
| Decisions | `docs/adr/` per repo | ADRs are public and append-only. |
| Agent supply chain | RAR notarization, sha256, publisher signing | Summon accepts verified cards only. |
| Who merges | the repo's CODEOWNERS | Changes arrive as draft PRs; nothing merges or publishes without an owner's approval. |

## B. Build-out, in milestones (each has a hard exit test)
| # | Milestone | Repos | Exit test (all automated) |
|---|---|---|---|
| **M0** | **Foundations:** every repo gets the skeleton, CODEOWNERS, `main` protection, required gates, secret scanning, release signing set up | rar-keeper, openrappter, RAR (our parts) | Every PR runs all the gates. A test PR that breaks the layer lint is blocked. |
| **M1** | **Contracts v1:** `rapp.v1` + `card.v1` (describe L0 as it is), `brainstem-api.v1` (L1 as it is), `rar-keeper.v1` (CLI, JSON, MCP), `openrappter-mcp.v1` | all | Conformance suites pass on both sides, and the drift watch runs nightly against upstream main. |
| **M2** | **RarKeeper core:** a Rust binary covering: file, adopt orphans, RAPP check, log/undo, needs, `--json` on every command, and the MCP server | rar-keeper | Parity with v1.3.1, ≥ 85% coverage on core, fuzzing of manifests and cards |
| **M3** | **Cards and decks:** card shell, shed and re-shell (byte-identical round trip), `deck-list`/`deck-use`, `summon <seed or 7 words>` with sha256 checks, and card generation for agents without one | rar-keeper, RAR (draft PR for shared card code) | Shed then re-shell gives the same bytes. A summon with a tampered sha is refused. A deck switch is undoable. |
| **M4** | **Brainstem steward:** run the pinned installer headless (pinned with its own `--version brainstem-vX.Y.Z`); start at login, health checks, restart, `update` with backup and auto-rollback, daily backup without secrets, sign-in watch through `needs` | rar-keeper | Kill test (back within 2 min), forced-failed-update rollback, and no secrets in any backup |
| **M5** | **Always-on and connect:** `serve` files new items within 60 s plus a daily sweep. `connect`/`disconnect` work with every MCP client, matched generically, and restore configs byte for byte. | rar-keeper | Drop-a-file test, and the disconnect-restores-exactly test |
| **M6** | **Carry:** `carry export/restore`. The bundle is cards, soul and memory, versioned, with no secrets. | rar-keeper | Carry test across clean HOME A → B on 3 operating systems: same answers |
| **M7** | **OpenRappter on the stack:** one Brainstem client, kernel copy retired (reversible). `ensure` heals the lower layers. A rappter hatches with a starter deck. Card table and decision cards in rich HTML. `openrappter mcp` hands off to other AIs. Lose-nothing rule. | openrappter | Standalone, ensure-and-heal, failure isolation, lose-nothing and UI contract tests |
| **M8** | **Installer and bundle:** `install.sh`/`.ps1` and a signed, notarized app; `bundle.lock`; channels nightly → beta → stable; staged updates | openrappter | Clean-machine one-liner reaches a healthy stack in < 3 min on mac, Linux and Windows; N-1 → N upgrade test |
| **M9** | **First live install:** an existing machine's orphans filed into its owner's RAR by draft PR; RarKeeper adopts the running Brainstem without restarting it; OpenRappter rebuilt, signed, signed in and answering; connect dry-run, then real only after approval | local | Report card in which every claim has a re-runnable check |
| **M10** | **Public launch:** rar-keeper releases and Pages site, RAR new-RAR template PR, OpenRappter release PR | all | Privacy, brand and layer lints green; 7 clean days on beta; an owner merges |
| **M11** | **Scale:** registry index sharding and CDN, a moderation and notarization queue for card submissions, opt-in field health, incident runbooks, quarterly threat-model review | RAR, all | Service levels met for 30 days on beta; one game-day drill run |

Dependencies: M0 → M1 → M2 → (M3, M4) → M5 → M6 → M7 → M8 → M9 → M10 → M11. M7 can start once M1 is done, working against the fakes.

## C. Who works on what
- **RK lane:** rar-keeper, M0 for its repo, then M2–M6. Also the shared card code, offered to RAR by draft PR.
- **ORP lane:** openrappter, M0 for its repo, then M7–M8 and the stack e2e tests.
- **Coordinator:** contracts M1, gates, cross-repo e2e, release trains, report cards.
- **Owners:** merges, upstream decisions, signing identities, launch call.

## D. What makes it production, not a side project
1. **Contracts and gates, not memory:** the rules are enforced by CI, so they hold no matter who or which AI is writing the code.
2. **Every claim has a test:** install, upgrade, carry, rollback and chaos run nightly on three operating systems.
3. **Nothing ships from a laptop:** signed, reproducible CI builds, staged channels and automatic rollback.
4. **The user's AI is never at risk:** atomic writes, journal and undo, versioned migrations, tested restores, and no secrets in any copy.
5. **Supply chain:** cards are verified by sha256 and publisher before they run, and there is an SBOM for every release.
6. **Operable:** `doctor`, health checks, runbooks, postmortems and service levels.
