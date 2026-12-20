# RarKeeper — product definition (v1.0, approved to build 2026-12-14)

## One line
**Install once, and from then on everything stays organized by itself.** One command gives anyone their own Brainstem plus an always-on keeper that files every agent and Brainstem on their computer into a RAR. Users never organize anything by hand.

## What it is: a service, not a tool
RarKeeper is the background service end users rely on from day one. The commands exist for AIs and power users. A normal user installs it and never has to touch it again.
- **Watches:** it notices new or changed `*_agent.py` files and new Brainstems as they appear, with a daily full sweep as backup.
- **Files automatically:** anything new goes into the user's own home RAR straight away, with its source, sha and date recorded. No prompt is needed, because it is the user's own private RAR, and it is undoable with `rar-keeper undo`.
- **Keeps itself current:** it updates itself, keeps its Brainstem healthy, and repairs anything missing.
- **Only interrupts for real decisions:** sharing into someone else's RAR, sign-in, or a conflict. Each is one plain sentence plus buttons, published on RarKeeper's own `needs` queue (`rar-keeper needs --json`, and the MCP `needs` tool). Whatever face is above it (the user's AI or any app built on RarKeeper) picks them up.
- **Runs the global Brainstem:** keeps it installed, running, updated, backed up and its agents filed. The user never has to maintain it.

## Plugs into any AI (the AI does it for the user)
Users don't have to learn RarKeeper. Whatever AI they already use can run it for them.
- **`rar-keeper connect [ai|--all]`:** finds the AI tools installed on the computer and adds RarKeeper as an MCP server, plus a short skill or instruction file, to each one's own config:
  - Copilot CLI and VS Code Copilot
  - Claude Code and Claude Desktop
  - Codex CLI, Gemini CLI, Cursor and Windsurf
  - any Brainstem. Apps built on RarKeeper register themselves through RarKeeper's MCP; RarKeeper never looks for them by name (LAYERS.md rule 1).
  - anything that speaks MCP, via `rar-keeper mcp`

  `init` runs `connect --all` automatically. `disconnect` removes exactly what it added. It never overwrites other entries in those configs.
- **AI-shaped tools:** every command is an MCP tool with a plain description of when to use it. Examples: "the user made a new agent, call `adopt`"; "the user asks what agents they have, call `summary`"; "the user asks to clean up, call `morning`".
- **Ask in plain words:** `rar-keeper do "<anything the user said>"` turns a request ("organize my agents", "share my weather agent with the team RAR") into the right commands. It uses the host Brainstem's reasoning, and shows the plan first for anything outside the user's own RAR.
- **Decisions go through the user's AI:** when RarKeeper needs a person, the connected AI asks them in chat, using one sentence plus buttons where the AI supports it. The AI then answers RarKeeper on their behalf. The user never opens RarKeeper itself.
- **Proof:** CI connects to Copilot CLI and Claude Code configs in an empty HOME, starts the MCP server, has a scripted AI client call `summary`, `adopt` and `undo`, and checks `disconnect` leaves the configs exactly as they were.

## Cards and decks (RAPP L0 formats, kept by RarKeeper)
Every agent in a user's AI can wear a **RAR card** (`.py.card`: the same agent plus a `__card__` shell with name, art, rarity and abilities, and a seed with a seven-word incantation). A **deck** (`.py.card.<Deck>`) is a named set of cards. A user's home RAR is their AI, and it is a collection of cards.
- **File:** new agents are filed with their card. If one has none, RarKeeper re-shells it from the registry or generates a card. Cards are never stripped from the RAR.
- **Load a deck:** Brainstem runs only bare `.py`. `rar-keeper deck use <Deck>` sheds the deck's cards into the Brainstem's `agents/` (logged, undoable). Brainstem is never changed.
- **Summon:** `rar-keeper summon <seed | seven words>` resolves the card through the user's followed RARs, checks its sha256, files it, then loads it.
- **Carry:** `carry export` writes the whole AI as cards plus soul and memory. Dropping the cards into any RAPP `agents/` folder runs them anywhere.

## Why it exists
**Your AI lives on.** RarKeeper is the part of the stack that makes this true. **A user's home RAR is their AI**: its soul, agents and memory, kept in open RAPP files in a place the user owns. RarKeeper keeps that AI whole and filed, so it can be carried to a new machine, a new model or a new tool. It never decides what the AI is; the layer above, or the user, seeds that.
- `rar-keeper carry export` writes one portable bundle (no secrets), and `rar-keeper carry restore <bundle or RAR>` brings it back on any machine. It ensures the Brainstem first, then puts back the soul, agents and memory, and checks that the agents answer.

## Where it sits
RAPP (the agent standard) is at the bottom, the Brainstem is built on RAPP, and RarKeeper is built on the Brainstem. See LAYERS.md. Every agent RarKeeper files is checked against the RAPP contract, and non-conformant files are filed as-is with a `rapp: false` flag, never rewritten.

## Who it's for
1. **AIs first.** Copilot CLI, Claude Code, Codex, Brainstem agents and any app built on RarKeeper drive it headless: JSON in, JSON out, MCP.
2. **People second.** Someone with no setup runs one line and ends up with a working Brainstem, a private RAR and a keeper that watches them.
3. **Power users with many RARs.** No special-case code, only config: a chosen home RAR plus followed and muted RARs.

## The three promises
| # | Promise | Proof (automated) |
|---|---|---|
| P1 | **From scratch to a working Brainstem in one command.** | CI on clean macOS and Linux with an empty HOME: install, Brainstem healthy, `ask` answers. |
| P2 | **No orphans, with no work from the user.** Every Brainstem and every `*_agent.py` on the device is filed into a RAR automatically, within a minute of appearing. | CI: drop a new `x_agent.py`; within 60 seconds `orphans --json` shows 0 and `log` shows it was filed. |
| P3 | **Safe by default.** Reads first. It writes only to the user's own RAR, never touches secrets, never takes someone else's port, and changes other people's RARs only through draft PRs. | Test suite plus a privacy-grep CI gate. |

## What ships (one public repo: `kody-w/rar-keeper`, MIT like kody-w/RAR)
| Piece | What it is |
|---|---|
| `rar-keeper` | One Rust binary, headless, with no runtime dependencies. Release builds for mac-arm64, mac-x64, linux-x64, linux-arm64 and win-x64. |
| `install.sh` / `install.ps1` | One-liners: download the binary, check its checksum, then run `rar-keeper init`. |
| `rar_keeper_agent.py` | A thin Brainstem agent that calls the binary, so a Brainstem can use RarKeeper by chat. It is the same file every new RAR ships. |
| `AGENTS.md`, `CLAUDE.md`, `SKILL.md`, `llms.txt` | Onboarding for any AI: what it is, the commands, the JSON shapes and the safety rules. |
| `template/` | What `rar-keeper new-rar` puts into a new RAR: registry.json, rar.config.json, RarKeeper agent, AI files, CI contract test. |
| `PRODUCT.md` | This file. It is the source of truth; changes to it come by PR. |

## Install flow (`rar-keeper init`, idempotent; also runs on first use of any command)
1. **Brainstem:** run `ensure` (below). The user ends up with a Brainstem.
2. **Home RAR:** if the user has none, create one, as a local folder plus an optional private GitHub repo (local folder first, see D2). Write `rar.config.json` and state under `~/.rar-keeper/`.
3. **Register:** put `rar_keeper_agent.py` into the Brainstem's `agents/` folder. That is the agents folder only; kernel files are never touched.
4. **First scan:** run `discover`, then `orphans`, then print a one-screen summary with next steps (sign-in if needed, and how many orphans there are to adopt).
4b. **Connect AIs:** run `connect --all`, so every AI on the computer can drive RarKeeper for the user.
5. **Run as a service:** `rar-keeper serve` is a small background service that starts at login (launchd on mac, a systemd user service on Linux, a Task Scheduler entry on Windows). It watches for new agents and Brainstems and files them, runs the `morning` sweep daily, and restarts if it crashes. `--no-service` skips this.

Flags: `--dry-run`, which shows every step and changes nothing; `--no-brainstem`; `--no-service`; `--home-rar <owner/repo|path>`; `--json`.

## Brainstem: its own, from scratch (the host intelligence)
- **`rar-keeper brainstem status | ensure | install | ask`**
- **Detect:** a Brainstem at `~/.brainstem/src/rapp_brainstem` (or a configured `host_url`) that answers `/health`. If one is there, use it and never reinstall over it.
- **Install:** run the official Brainstem one-liner (`install.sh`/`install.ps1`) unmodified, pinned with its own `--version brainstem-vX.Y.Z` flag and checksum-checked. The installer asks no questions, and its own CI installs it headless. It ends by starting the server in the foreground, so RarKeeper runs it with no terminal attached, waits for `/health`, then supervises the server. It is never forked or patched: RarKeeper builds around Grail, not in it.
- **Sign in:** handled by the Brainstem's own device-code flow. RarKeeper only reports `needs_sign_in` with the exact step to take and never stores tokens.
- **Host intelligence:** `rar-keeper ask "<question>"` posts to the Brainstem's `/chat` with RarKeeper's facts attached (RARs, orphans, installed agents) and returns the answer. Every other command works without the Brainstem; it only adds reasoning.
- **Two-way:** the Brainstem can call RarKeeper through `rar_keeper_agent.py`.

## Brainstem steward (RarKeeper runs the global Brainstem so the user never has to)
The global Brainstem is managed, not abandoned. The `serve` service takes charge of it:
- **Keeps it running:** starts it at login, health-checks `/health` every few minutes, and restarts it if it dies. It runs on the Brainstem's own port; RarKeeper supervises the process and never binds that port itself. If a Brainstem is already running, RarKeeper adopts it as it is, without a restart.
- **Knows which Brainstem it has:** a Brainstem comes from a *distribution*: the upstream installer, or a downstream one that ships the same engine under tags (for example, a vendor's agents library). RarKeeper reads the checkout's own remote and `rapp_brainstem/VERSION`, and updates only from that same distribution, by tag, never from `main`. It **never downgrades**; if the other channel is behind, it waits.
- **Keeps it updated:** checks that distribution for new `brainstem-v*` tags and upgrades only through the official installer, pinned and checksum-checked. It backs up first and rolls back automatically if the upgraded Brainstem fails its health check or a test `ask`. Kernel files are never patched by RarKeeper.
- **Keeps its agents organized:** every agent in the Brainstem's `agents/` folder is filed into a RAR. Agents installed from a RAR are kept at the RAR's version. Drifted copies are reported, and refreshed only if they are unmodified. Broken agents (import errors) are moved aside with undo, and the user is told in one line.
- **Keeps it signed in:** watches sign-in status. If it lapses, the user's connected AI or the Brainstem UI asks them to sign in again with the exact step. Tokens are never read or stored by RarKeeper.
- **Backs it up:** soul.md, `.brainstem_data/` and its agent list go into the home RAR's `brainstems/<machine>/` snapshot daily. Secrets (`.env`, `.copilot_*`) are never included.
- **Contract:** RarKeeper relies only on what the Brainstem itself promises never to break, its *userspace*: the `/chat` request and response, `/health`, the install one-liners, the on-disk layout (`~/.brainstem`, `.env`, `.brainstem_data/`), and the agent contract (`*_agent.py`, `BasicAgent`, `perform()`). See `contracts/brainstem-api.v1.md`.
- **Tiers:** the Brainstem engine has three self-contained tiers: the local Brainstem, a cloud tier (Azure Functions, with persistent memory) and an M365 tier (Copilot Studio). RarKeeper stewards the local tier. The same agent files run on every tier, so later `carry` can move a user's AI to the cloud tier too.
- **Commands:** `brainstem status | ensure | install | start | stop | restart | update | rollback | backup | ask`.
- **Proof:** CI kills the Brainstem and checks it comes back within 2 minutes. It also forces a failed update and checks the automatic rollback leaves a healthy Brainstem.

## Commands (all accept `--json`; `help --json` lists the schema; `mcp` exposes them all as tools)
| Group | Commands |
|---|---|
| Setup | `init`, `connect`, `disconnect`, `doctor`, `update-self`, `uninstall` (leaves the Brainstem and RARs alone; disconnects every AI) |
| Plain words | `do "<request>"` |
| Brainstem | `brainstem status/ensure/install/start/stop/restart/update/rollback/backup/ask` |
| RARs | `rars`, `discover`, `follow`, `mute`, `unmute`, `dedupe` |
| Contents | `summary`, `list`, `show <agent>`, `changes`, `installed`, `federation`, `search <words>` |
| Orphans | `orphans` (every Brainstem and `*_agent.py` on the device: accounted for by sha, by name only, or orphan), `adopt <path or --all>` |
| New RARs | `new-rar <name>`, which scaffolds a RAR from `template/` with RarKeeper built in |
| Carry | `carry export`, `carry restore` (your whole AI, portable) |
| Service | `serve` (the background service), `service status/start/stop`, `undo <adoption id or --last>`, `log` (everything it filed and why) |
| Daily | `morning` (discover, changes, orphans, digest), `digest` |
| Trusted only | `progress`, which runs an agent's own `status`, only for RARs marked trusted |

**Exit codes:** 0 ok · 1 error · 2 bad usage · 3 needs a person (sign-in or a decision) · 4 orphans found (with `--strict`).

## Orphan rules
- **Scan:** home, `~/src` and Brainstem roots, skipping noise: `.git`, `node_modules`, venvs, build output, caches and worktree duplicates (configurable).
- **Accounted for:** the file's sha matches some known RAR entry. Name-only matches are reported as **drifted**, not as accounted for.
- **Brainstems:** each Brainstem install found (`brainstem.py` plus `agents/`) is listed. Each must have a home RAR recorded in `brainstems.json`.
- **Adopt (automatic):** the service copies the file unchanged into the user's home RAR under `orphans/@<owner>/`, with `index.json` (source path, sha, date) and a registry section. It is logged and undoable. RARs the user doesn't own change only through a draft PR, and only after the user says yes.
- **Never adopted:** secrets, files that look like credentials, and paths the user has excluded.

## Safety rules (enforced in code and tests)
1. Never read, copy or print secrets (`.env`, tokens, `.copilot_session`), and never put them into a RAR.
2. Never bind a port itself. It supervises the global Brainstem on that Brainstem's own port (7071 by default) and leaves any other process alone.
3. Never modify Brainstem kernel files or another person's RAR directly.
4. Never run `federate.py submit`, push to someone else's repo or publish without being asked.
5. Every file it writes is listed in `doctor --json`. `uninstall` removes exactly those files.

## State
`~/.rar-keeper/` holds config.json, rars.json, seen.json, cache/ and logs/. On first run it migrates from an older RarKeeper state folder if one exists (path set in config).

## Distribution and integration
- **New RARs:** kody-w/RAR's new-RAR path and `rar-keeper new-rar` both use `template/`. This reaches kody-w/RAR only through a draft PR.
- **Apps built on RarKeeper** bundle the binary and call it through its contracts.
- **Updates:** `update-self` checks GitHub Releases and verifies the checksum before swapping the binary.

## Done means
- **CI green:** clean-machine install on mac/linux/windows, Python/Rust parity, clean clippy, privacy grep.
- **Clean-machine demo:** empty HOME, then the one-liner, then a healthy Brainstem, `ask` answering and the service running. A new agent file is filed by itself, and `undo` reverses it.
- **The maintainer's own machine:** every Brainstem and agent accounted for, with a re-runnable check for each claim.

## Out of scope for v1
- No GUI. Apps built on RarKeeper provide faces.
- No hosted service and no telemetry.
- No editing agents' code; adopt copies files exactly as they are.

## Decisions (2026-12-14; each is one config switch to change)
- **D1 — RarKeeper's brain:** ~~its own Brainstem~~ **Decided 2026-12-14: RarKeeper takes control of the global Brainstem**, so the Brainstem is never left orphaned for the user to maintain by hand. On every machine, the global Brainstem is RarKeeper's brain and its job to look after (see "Brainstem steward"). There is no second Brainstem.
- **D2 — A new user's home RAR:** a local folder first (`~/.rar-keeper/home-rar`, a git repo with no account needed); `rar-keeper publish --private` puts it on GitHub when they choose. Existing users point it at their own RAR. Switch: `--home-rar`.
- ~~D3~~ **Decided 2026-12-14:** agents are filed into the user's own RAR automatically, with undo available. Reason: end users should never organize anything by hand.
- **D4/D5 and the stack packaging** are decisions about the layer above RarKeeper. Per LAYERS.md they live in that layer's repo, not here. RarKeeper only promises its contracts (`contracts/rar-keeper.v1.json`) and its `needs` queue.
