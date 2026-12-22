# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

New changes are written in [changes/](changes/README.md), one file each, and moved here at a release.

## [Unreleased]

### Added

- **You decide which machine tries new builds.** The first was always the one with the lowest id, a random number: on one pack an employer's PC. A machine with `update.onlyProven` takes only what another one has run safely, and nobody waits for it to go first.
- **An instance looks at the machine it lives on.** `openrappter device` finds the jobs that run there by themselves and says which of them fail or hang. A resting gateway looks once an hour and says how many need a hand. Names stay on the machine. On its first Mac it found 72 jobs, 6 of them in trouble. The first step of taking in what a device already has ([docs/device.md](docs/device.md)).
- **How software that builds itself is grown.** `docs/growth.md`: the pattern OpenRappter is built by, for any project that AI builds: what starts a change, what attacks it, how it spreads and goes back, and what stays with the person.
- **The builder repairs its own pull request when its checks fail on GitHub.** It asks for the check again first; when it fails twice on one commit, the writer gets what failed, on top of today's main, and the same checks and second reader follow. Two repairs at most, and none once a person has a hand in it. See `docs/builder.md`.
- **Paired members share their work lists.** `openrappter findings --pack` shows what went wrong on every member, and a member whose builder is on tells the others what it fixed. With `builder on --pack` it also works on their faults; a person merges those. A member takes its own names and folders out of the text first. See [docs/findings.md](docs/findings.md).
- **Outdated CI runs are tidied away every hour.** 86 runs for closed pull requests and old commits had held the macOS runners, so nothing newer could finish. See `docs/homeostasis.md`.
- **Auto-approve mode.** `openrappter needs auto on [--for 2h] [--tasks]` is a time-boxed switch per machine. It answers fold, collapse, restart, tidy and update cards (tasks from paired machines only with `--tasks`) and leaves single steps such as a shell command, large items, paid, publish, delete, remote creation, memory, invitations, unknown joins and everything else to the owner. See docs/stand-in.md.

### Fixed

- **Members that update at the same moment no longer blame each other's build.** A member tells the paired ones before it restarts for an update, and for a limited time its silence counts as not known instead of lost. A build that does cut a member off is still put back.
- **An update no longer waits five minutes for a gateway that was left behind.** An old gateway process that was alive but not listening was taken for the new one coming up, so the machine was out of reach for five minutes at each update. Only a process that was not there before the stop counts now.
- **An upgraded Node no longer costs the database.** After the machine moved to another version of Node, no update repaired `better-sqlite3` and none said so. It is repaired like a missing module, and left alone only when the gateway may still run with the other version; then the update says that.
- **The control panel's settings page shows your settings.** It was always empty, and saving wrote a file nothing reads, or failed. It now shows what this copy runs with: switches, amounts and a short list of fields known to be harmless; of everything else only that it is set. It does not change them: they say who may approve. Buttons that called functions the gateway never had are gone (the file editor, the skill switches and the live stream page, whose pictures never reached it). A test asks for everything the page calls, and the page's own 27 broken tests run in CI.
- **The check of the database module does no harm.** With two versions of Node on a machine, an update could rebuild a healthy `better-sqlite3` for the wrong one and leave the gateway without its database; and a machine that could not build the module took no further updates. An update is now done with the Node the gateway runs with, also when another one gave the command. The updater tells a missing module from one made for another Node, builds it where npm runs no install scripts and it was built by hand before, and refuses a build only when the module worked before and does not in the new one. Written by the builder, from an outside read of its first change.
- **The control panel is there after an install or update.** Nothing built the web page, so its address answered "Not found". It is part of the normal build now and is swapped and put back together with the gateway. A machine that cannot build it still gets its gateway.
- **Scheduled jobs from the web page and the menu bar app run.** Creating or removing one answered with success and changed a list nothing ran from. They go to the scheduler now, are saved, and show how each run went. A schedule it cannot keep is refused in words.
- **Stop stops an answer.** The button called a function the gateway did not have. No more words arrive, no further tool is called, and the answer is remembered nowhere, also not for later. What a tool had begun runs to its end.
- **No address can end the gateway.** With the control panel installed, a request for `/%`, which any web page can cause, ended it. It is answered with 400, and the panel shows itself in no other site's frame.
- **Results of scheduled jobs go to Telegram only when you say where** (`CRON_TELEGRAM_CHAT_ID`). There was a chat number in the code.
- **The builder can push where OpenRappter is signed in to Copilot.** A `GITHUB_TOKEN` in OpenRappter's settings went before the owner's own `gh` sign-in, so every build was refused with "not signed in". It uses the sign-in `gh` keeps now, and says what GitHub answered.
- **A busy main no longer keeps the pack on old builds.** Each member took only the newest build, so every merge during the 30 minutes in which the first one tried it started the wait again. A build a member has run for that time is now what the others take, also when a newer one is out. An answered update card installs the build it named, and `openrappter update --to <commit>` takes one by hand.
- **Builder: a repaired pull request is not merged under its old words.** When GitHub had not taken the new title and text yet, taking in `main` could make the builder forget them. And a title that was cut at a space no longer looks like somebody else's.
- **`openrappter need help` asks, instead of offering a command.** Two everyday words were taken for a mistyped command ("please help" for `lease help`).
- **The menu bar app gets real answers from the gateway.** Both use port 18790. The gateway answered every question over HTTP with "Received:" and the question itself, and the app showed that as the AI's words and sent it back with the next question. `POST /chat` now asks the assistant, the way a Brainstem is asked. A conversation with an id is kept with the others, so the web page shows it too.
- **A note beside a card no longer closes it.** An assistant or an older program that wrote only a label made the card disappear everywhere, and the owner's own answer was refused, also from the phone. Nothing was approved by it, so the same question came again and again. The card stays open now, and the note is kept.
- **Two folds from one member no longer trip over each other.** The gateway's own check-in and a fold someone started could take in the same material at once; one then failed with "No approved fold" or "Holding hash mismatch" and could undo what the other had just taken in. One now waits for the other, also between processes.
- **`openrappter` hears every word, and says when a command does not exist.** `openrappter fix my notes` passed on only "fix". A mistyped command, or one that only the Python version has, went to the AI, which made up an answer. Now all words count, `openrappter statu` asks whether you meant `status`, and `openrappter --task "..."` says anything as it is.
- **Macs do their resting work.** The gateway rests only with 4 GB of memory to spare, and counted only pages macOS calls free. macOS keeps those near zero and gives up cached files when asked, so a Mac with 6 GB to spare showed 1.5 and never did a single pass: no pulse, no look for updates, no tidying, and a builder that was switched on would not have started. It now counts cached files as available, as Activity Monitor does.
- **The Mac app no longer installs the gateway at the lowest priority.** It was marked as a background process, so on a busy Mac it froze for seconds to minutes and other members took it for gone. A gateway installed before keeps the old setting until the app installs it again.
- **A gateway that finds its port taken ends instead of staying behind.** It looked alive to the system that keeps it running, so nothing took over when the other one stopped. An update also gives a supervised gateway five minutes to come back before starting one itself.
- **A question about an update goes away when it no longer matters.** "Update to build X?" stayed open after the machine had that build or a newer one. It is now closed, without an answer in your name.
- **The reply to a remote task is kept when the waiting command ends.** A task delivered directly left no record on the sender, so stopping the command lost the answer. It is now noted before it is sent, the member hands its answer back at a later check-in, and `openrappter lan outbox read <id>` shows it. See `docs/lan.md`.
- **A member is found on whichever network port it uses.** Discovery announced itself, and looked, on a single port, on a Mac always the first one. A Mac mini on Wi-Fi whose Ethernet port held some address could not be found to join, though paired machines reached it. It now uses every network the machine is on.
- **A gateway crash leaves its reason behind.** An error nobody caught, or one discarded promise that rejected, ended the gateway and no finding said so. It is now written down as a `crash` finding with a shortened stack, and the gateway still exits with a non-zero code so its supervisor starts it again. See `docs/findings.md`.
- **git is no way round an approval.** An assistant's shell could still have git write into the OpenRappter home, or start a program named by a repository it had made itself, without asking. git commands that write there now ask first, the file tool writes nothing below a `.git` folder, and git runs with settings that win over the repository's. Folders with a space in their name no longer make every git command ask.
- **A restarted member can be found on the network again.** A gateway that started while the copy it replaced was still answering heard its own name, took it for a stranger's and never announced itself, so new machines could not find it to join until another restart. It now always announces itself, and does so afresh every ten minutes in case the network went away. Another program holding the discovery port no longer ends the gateway.
- **A number you text answers the latest question, also when two went out together.** Two questions announced in the same moment could share one file time, and the number then answered the older one. It also made a test fail now and then on Linux.
- **Time asleep is no longer reported as a gateway stall.** The clock runs on while a Mac sleeps, so doctor reported a laptop that had slept for fifteen minutes as stalled for fifteen minutes. Windows is the same. The sleep the system recorded is now taken off; a gateway that was starved or stopped while the machine was awake is still reported.
- **One overloaded member no longer holds up the pack's updates.** A build was put back because another member, busy with something else, did not answer for a moment; every member then refused that build. The updater now asks for up to three minutes, and when the member stays silent on the previous build too, it does not count against the build.
- **Asking when the keyboard was last used no longer silences the gateway.** Every minute it asks the system how long the machine has been idle and, on a Mac, how much memory is free. It answered nobody until the reply came, which could take over five seconds on a busy machine. It now goes on answering meanwhile.
- **A gateway never scans its inventory on its own thread.** When the first scan after a start failed, the next request ran one there and the member went silent for minutes. It now says it is not ready and tries again soon, and one slow `git` answer no longer loses the whole scan.
- **A busy machine can take a build again.** The updater put a good build back for one freeze of five seconds, on a machine whose old build had frozen dozens of times that day. Where the running build itself froze within the last day, only a freeze of a minute counts against the new one; freezes of a build that was put back do not loosen anything.
- **Going back to an older build keeps the resting work going.** A resting step saved by a newer build was an unknown name to the older one, and every pass failed on it. Unknown steps are now left out.
- **A frozen gateway is stopped, not skipped.** `gateway stop`, `gateway restart` and `openrappter update` asked the gateway once whether it was there and gave it one second. On a busy machine it did not answer in time, was taken for stopped, and the old build went on running, so a good update was put back. A port that is held but silent now counts as a running gateway, and it has three minutes to act on the request.
- **An update waits for a supervised gateway instead of starting a second one.** On a member whose gateway is kept alive by a system service, the old copy went on answering for a minute while it shut down; the updater read that as the new build failing, and after twelve seconds started a copy of its own beside the service. It now waits up to three minutes while a gateway process is alive or the port is held, and gives the old copy two and a half minutes to stop answering. The build was put back safely both times.
- **An update no longer mistakes a busy or slow-starting gateway for a stopped or broken one.** Found on the first real update of a large home: one quick probe after the build said the gateway was not running, so the new build was put in place without a restart or a check; and that gateway takes two minutes to start, where the watch allowed fifteen seconds. The updater now asks several times and looks at the port itself, gives starting up to five minutes, and begins the watch when the new build first answers.
- **A member that shows other members' questions can be restarted and updated.** A copy of another member's never-expiring question is kept in files, so it no longer holds `gateway stop`, `gateway restart` or `openrappter update`. Found on the first real update of the lead member, which was refused by a question relayed from another machine. A relayed join still holds.
- **Owner and repositories questions no longer hold a gateway restart.** `gateway stop` and `gateway restart` refuse while a gateway-issued card is open, so that a join waiting on the owner is not cut. The two Absorb questions that never expire ("Absorb material from <owner>?" and "Add these repositories to Absorb?") were caught by the same guard, which left a member unable to restart until the owner answered. They are resumed from files alone, so they are now let through; every other gateway card still holds. Found on a Windows member that had three owner questions open when a fix build arrived.
- **An assistant's own tools can no longer approve what it asked for.** Its file tool could write the answer to an approval card, the settings or sign-ins. In the OpenRappter home it now writes only to `workspace/`, and never a file the settings name or the code that is running. A git command that can start another program, and a single `&`, ran without asking; both now need approval.
- **On Windows, a judge or healer that runs too long is ended, and a script can receive the daily digest.** The time limit signalled a process group, which Windows does not have, so the program ran on.
- **A machine short of memory still looks after itself.** Below 4 GB free the whole resting pass was skipped, on a laptop in daily use for hours on end: no pulse, no update question, and outdated questions stayed open. Only the heavy steps are left out now.
- **On Windows the gateway no longer opens a console for every small program it starts.** It runs without a window, so Windows made one each time, about two seconds a call. An inventory scan took 45 to 60 seconds, around the clock; it now takes about four.
- **On Windows two programs saving a memory at once no longer lose one.** The Python memory agent locked its file on macOS and Linux only. On every system it also no longer takes a damaged file for an empty one, which erased the rest at the next save.
- **The assistant no longer forgets everything because of one bad moment.** A memory file that could not be read, for example because another program was halfway through writing it, counted as empty, and the next thing remembered was saved over all the rest. Several memories saved at once also replaced each other. Saves are now whole, take turns, and stop with an error when the file cannot be read.
- **`openrappter findings show <id>` opens what a paired member noticed.** `findings --pack` listed it, and `show` then said "No such finding". Closing one that belongs to another member now says where to close it.
- **A machine that is short of memory still updates by itself.** With `update.mode: auto` it waited for 4 GB free, as every resting step does. A laptop in daily use seldom has that, so it never took a build. Updates have a limit of their own now, `update.minFreeGB`, 1 GB by default.

### Added

- **The builder: OpenRappter fixes itself.** `openrappter builder on` takes one finding at a time while the machine is idle, has a coding assistant fix it in a checkout of its own, runs the checks, has a second assistant read the change, and opens a pull request. `--merge` also merges the ones the merge rule allows, in a short list of places; everything else waits for a person. Off until the owner turns it on ([docs](docs/builder.md)).
- **Findings: a work list that fills itself.** A failed doctor check, a build that would not compile or was put back, and a gateway stall of five seconds or more are each written to `<home>/findings/`, counted when they repeat and closed when they stop (`openrappter findings`). The list stays on the machine. With it comes a written merge rule for any builder ([docs/hive-protocol.md](docs/hive-protocol.md)).
- `openrappter update` now updates: it builds the new commit beside the running copy, checks leases and cards, swaps,
  restarts, checks the pack still connects in both directions, and puts the previous build back by itself if anything
  is worse. `--check`, `--rollback`, `--force`. See docs/update.md.
- A pack keeps itself on one build: members take a new build one at a time (`update.mode`: ask, auto, off).
- Inventory scans run in the background; a gateway that stalls says so; a member that connects but does not answer
  shows as slow to answer.
- **Dual-use binary classification** (RAI hardening, closes audit must-fix #3's mechanism) — `exec-safety.ts` now tags network-fetch/install/arbitrary-exec/permission binaries (`curl`, `wget`, `pip`, `npm`, `npx`, `yarn`, `pnpm`, `node`, `python`, `tsx`, `chmod`, `chown`) via `DUAL_USE_BINS`; every `SafetyCheckResult` carries `dualUse` + `requiresApproval` so an approval layer can gate them (still `safe` under the default policy — backward-compatible). New opt-in `ExecSafety({ strictDefaults: true })` starts from the safe set minus dual-use binaries, so they return `safe: false, requiresApproval: true` unless explicitly re-added. Injection detection still precedes classification (a `curl … | sh` is blocked, not merely gated). `isDualUse()` helper; 6 new tests (suite 3109 → 3115).

### Added

- **Brainstem device-code auth** (kernel parity) — `POST /login` starts the GitHub device flow (same `COPILOT_CLIENT_ID` GitHub App as the RAPP kernel, producing `ghu_` tokens), `POST /login/poll` captures and persists the token in the kernel's `.copilot_token` JSON format (legacy plain-text reads supported), `GET /login/status` reports state. Token resolution: env → saved file → gh CLI (`gho_` OAuth tokens skipped — they 404 on the Copilot exchange, same lesson the kernel encodes). Copilot session now caches with `expires_at` + 60s buffer and re-exchanges when stale. 5 new auth-parity tests (Python suite 655 → 660).

### Added

- **OpenRappter Brainstem** (`python/openrappter/brainstem.py`, `python -m openrappter.brainstem`) — the local-device-first rappter: a stdlib-only (zero-dependency) HTTP server wire-compatible with the RAPP brainstem kernel so all training transfers. Same routes (`/chat`, `/health`, `/agents`, `/agents/import`, `/agents/export/<f>`, DELETE `/agents/<f>`, `/version`, `/models`), same JSON envelopes, same single-file agent contract with kernel-parity import shims (`agents.basic_agent` / `basic_agent` → OpenRappter's BasicAgent — the exact mirror of how the RAPP kernel shims `openrappter.agents.basic_agent`). Packaged OpenRappter agents form the default pool; user drop-ins in `~/.openrappter/brainstem/agents/` hot-load per request and override by name. `/chat` runs the Copilot tool loop (same token-exchange handshake as the kernel; `GITHUB_TOKEN` or `gh auth token`). Default port 7072 (`PORT=7071` for full drop-in). 8 wire-parity tests including a RAPP-authored agent dropping in unchanged and a full tool-loop round; verified live end-to-end with real Copilot on claude-sonnet-5. Also fixes a 30s `socket.getfqdn()` reverse-DNS hang per server bind on macOS.

### Added

- **Weighted sentiment words** (Roadmap 2.5 graduated scoring) — `SENTIMENT_WORD_WEIGHTS` intensity tiers (mild 0.5 / strong 1.0; flat word lists now derive from the map, preserving membership for the negation counter and input-difficulty scorer); generated `analyzeSentiment()` scores by weight, so "amazing" moves the needle twice as far as "good" and three milds barely offset one strong. Behavioral test executes the actual generated method (brace-extracted from catalog output), not a recomputation.

### Added

- **Simpson's Diversity Index** (Roadmap 2.5 graduated scoring) — generated `wordStats()` now reports `simpson_diversity` (1 − Σn(n−1)/N(N−1)) and `checkWordStats`'s `has_diversity` check uses it (threshold D >= 0.7, inclusive) instead of the raw unique/total ratio — repetition is weighted by frequency, so one dominant word is penalized even when many words are unique. E2E evolution test asserts the real generated capability emits valid entropy and Simpson values.

### Added

- **Character-level cipher verification** (Roadmap 2.5 graduated scoring) — `checkCaesarCipher` gains a `char_shift_valid` check that verifies every character is shifted by exactly ROT13 (case preserved, punctuation passed through); a transform that merely roundtrips (e.g. string reversal) now fails. Cipher denominator 3 → 4 checks; 3 new tests.

### Added

- **Soul-to-soul communication** (Roadmap 1.2) — agents invoked through a soul now receive a `_soul` handle in kwargs (`{ id, chain, summon(rappterIds, message, mode) }`) that summons sibling souls through the manager. An ancestry chain rides every nested invocation: summon cycles (a → b → a) are blocked, depth is capped at `MAX_SOUL_SUMMON_DEPTH` (3), and souls loaded without a manager degrade gracefully. 4 new tests.

### Added

- **`rappter.create` RPC** (Roadmap 1.2) — create and load a soul from a natural-language description: name inferred via LearnNewAgent's keyword convention (explicit name wins), kebab-case id with collision suffixing, and an auto-derived `systemPrompt` so identity injection carries the persona to agents; `persist: true` saves the config. `RappterManager.createSoul()` + 6 new tests; rappter RPC surface now 13 methods.

### Added

- **RAPP brainstem drop-in compliance harness** (`python/tests/test_brainstem_compliance.py`) — proves every `*_agent.py` in `python/openrappter/agents/` runs when dropped into a rapp-installer brainstem (kody-w/rapp-installer, per rapp-spine). Replicates the kernel's `_load_agent_from_file` contract in a clean subprocess per agent: kernel `BasicAgent` (vendored verbatim as a fixture), import shims exactly as the brainstem registers them, zero-arg instantiation, registration by `instance.name`, and `to_tool()` for the /chat loop. Unshimmed `openrappter.*` imports fail exactly as they would in a real brainstem (validated with a negative control). Result: **12/12 agent files compliant**; 13 new tests.

- **Input difficulty scoring** (Roadmap 2.5, completes the quick-wins block) — `scoreInputDifficulty(input)` rates per capability whether the input gives it a fair chance (word/unique-word minimums, alphabetic content, pattern categories present, sentiment-bearing words), with reasons listing exactly what's missing; `EvolutionReport` now carries `input_difficulty` so a weak capability score can be attributed to unfair input instead of a broken capability. 8 new tests.

- **Per-capability trajectory tracking with confidence gating** (Roadmap 2.5) — `EvolutionLineage` now includes `capability_trajectories`: an independent regression slope per capability, where a direction (improving/declining) is only reported when `|slope| > 2 × standard error` with 3+ data points — noisy histories read as stable instead of falsely trending. New `computeCapabilityTrajectories()` export; shared `linearRegression()` helper now backs the overall trajectory too.

### Fixed

- **Shared-agent context clobbering in parallel summons** — souls built from the default pool share agent instances, and `BasicAgent.execute()` stores per-invocation context on the instance; parallel `all`/`race` summons let one soul's context (including `soul_identity`) overwrite another's mid-invocation. Executions are now serialized per agent instance inside `RappterSoul.invoke` (distinct agents still run fully parallel).

- **Soul identity injection** (Roadmap 1.2) — a soul's identity (id, name, description, emoji, systemPrompt, model) now flows into every agent invocation via data sloshing as `upstream_slush.soul_identity`; previously `systemPrompt` and `model` were stored on the config but never used
  - New `SoulIdentity` type; `RappterSoul.identity` getter; `RappterSoulStatus` now includes `systemPrompt`
  - In chain mode each soul injects its own identity; optional fields are omitted when unset
  - 4 new tests in `rappter-manager.test.ts` (suite now 3081 tests)

- **OuroborosAgent scoring quick wins** (Roadmap 2.5) — two capability-assessment upgrades
  - Lexical entropy: generated `wordStats()` now reports Shannon entropy over the word frequency distribution; `checkWordStats` gains a `lexical_entropy` check (threshold H >= 2.0), making trivially repetitive input fail
  - Negation handling: generated `analyzeSentiment()` flips polarity for sentiment words preceded by a negator within a 2-token window ("not good" scores negative) and reports flipped words in `negated`; `checkSentiment(s, inputText)` gains a `negation_handled` check that independently recomputes expected flips from the input
  - Shared sentiment vocabulary (`SENTIMENT_POSITIVE_WORDS`, `SENTIMENT_NEGATIVE_WORDS`, `SENTIMENT_NEGATORS`) exported as single source of truth for generated agents and the judge
  - Denominators: word stats 5 → 6 checks, sentiment 4 → 5 checks; ouroboros suite 81 → 86 tests

### Fixed

- All 8 outstanding ESLint warnings (unused imports/variables in `twin-methods.ts`, `pii.ts`, `index.ts`, and 2 test files) — lint is now warning-free

- **Soul config persistence hardening** (Roadmap 1.2) — persistence is now backed by a dedicated `SoulStore` (`gateway/soul-store.ts`) with filename-safe ID validation (blocks path traversal via `saveSoulConfig`), config shape validation on load, corrupt-file tolerance, and an injectable souls directory for tests
  - `RappterManager` persistence methods (`saveSoul`, `saveSoulConfig`, `deleteSavedSoul`, `listSavedSouls`, `loadSavedSouls`) now delegate to `SoulStore`; new `restoreSouls()` reports restored/skipped/failed IDs; `loadSoul` gains a `persist` option
  - 4 new RPC methods: `rappter.save`, `rappter.persisted`, `rappter.restore`, `rappter.forget` (save/restore/forget require auth)
  - Gateway startup restores all persisted souls after loading the default soul
  - `soul-store.test.ts` — 27 new tests (store, manager integration, RPC end-to-end)

## [1.9.1] - 2026-02-22

### Added

- **Showcase #20: Agent Stock Exchange** — multi-round marketplace simulation where 3 analyst agents bid on 20 deterministic tasks across 4 categories (data/web/security/infra). Exercises AgentGraph, BroadcastManager, AgentRouter, and BasicAgent + data_slush simultaneously. Emergent specialization, reputation effects, and wealth distribution.
- **5 remaining UI-called RPC methods** registered in method files for MockServer/test parity
  - `chat.messages` — retrieve session messages with optional limit
  - `channels.send` — send a message via channel registry
  - `agents.files.read`, `agents.files.write` — read/write agent files via registry
  - `config.apply` — apply raw config with configManager or in-memory fallback
- 16 new tests across `dashboard-rpc.test.ts` and `gateway-rpc-methods.test.ts`
- Total test count: 2769 tests across 106 files

## [1.9.0] - 2026-02-22

### Added

- **Dashboard RPC parity**: All 12 UI pages now fully functional — 19 missing RPC methods registered
  - `chat.list`, `chat.delete` — session management for chat and sessions pages
  - `cron.list`, `cron.add`, `cron.enable`, `cron.run`, `cron.remove` — full CRUD for cron page
  - `skills.list`, `skills.toggle` — skill listing and enable/disable for skills page
  - `agents.list` — agent summary listing for agents page
  - `channels.list`, `channels.connect`, `channels.disconnect`, `channels.probe`, `channels.configure` — channel ops for channels page
  - `connections.list` — device listing for devices page
  - `status`, `health` — system info for debug and presence pages
- 3 new method files: `channels-methods.ts`, `connections-methods.ts`, `system-methods.ts`
- `dashboard-rpc.test.ts` — 30 new handler tests for all dashboard RPC methods
- Updated `gateway-rpc-methods.test.ts` — 25 → 55 tests covering 18 method groups
- Total test count: 2753 tests across 106 files

## [1.8.2] - 2026-02-22

### Fixed

- Stale version references in `CLAUDE.md` (1.6.0 → 1.8.0) and `skills.md` (1.4.0 → 1.8.0)
- Empty `__init__.py` files in 7 Python sub-packages now have proper exports with `__all__`

### Added

- Export tests for all 7 Python sub-packages (`test_module_exports.py`)
- CHANGELOG entries for v1.5.0–v1.8.1

## [1.8.1] - 2026-02-22

### Added

- **Parallel AgentGraph** execution in Python (`python/openrappter/agents/graph.py`)
- 9 Python showcase ports: Darwin's Colosseum, Infinite Regression, Ship of Theseus, Panopticon, Lazarus Loop, Agent Factory, Swarm Vote, Time Loop, Ghost Protocol
- 11 new Python modules: channels, config, gateway, mcp, memory, security, storage sub-packages
- 81 new Python tests across showcase and parity test suites
- Version bump to 1.8.1 in `package.json` and `pyproject.toml`

## [1.8.0] - 2026-02-17

### Added

- **Python parity**: `AgentChain`, `AgentGraph`, and `AgentTracer` ported to Python
- Chat methods for gateway WebSocket protocol
- 151 new tests across TypeScript and Python
- Swift agent fixes for actor isolation

## [1.7.0] - 2026-02-14

### Added

- **Phoenix Protocol**: Self-healing agent orchestration (32 tests)
- **19 Showcase Prompts**: Advanced agent orchestration patterns with runnable examples
  - The Architect, Ouroboros Accelerator, Swarm Debugger, Mirror Test, Watchmaker's Tournament
  - Living Dashboard, Infinite Regression, Code Archaeologist, Agent Compiler, Doppelganger
  - The Inception Stack, Data Sloshing Deep Dive, Memory Recall, Channel Switchboard
  - Config Hotswap, Persistence Vault, Healing Loop, Authorization Fortress, Stream Weaver
- Showcase dashboard UI page (`<openrappter-showcase>` Lit web component)
- Showcase RPC methods: `showcase.list`, `showcase.run`, `showcase.runall`
- 176 showcase tests (all deterministic, no LLM calls)

## [1.6.0] - 2026-02-12

### Added

- **AgentGraph**: DAG executor with parallel execution, topological sort, cycle detection, multi-upstream `data_slush` merging
- **AgentTracer**: Span-based observability for agent execution (start/end/duration/inputs/outputs)
- **MCP Server**: Expose agents as Model Context Protocol tools via JSON-RPC 2.0 over stdio
- **Dashboard REST API**: HTTP endpoints for web dashboard (`/api/agents`, `/api/traces`, `/api/status`)
- Python parity tests for broadcast, router, subagent patterns

## [1.5.0] - 2026-02-11

### Added

- **AgentChain**: Sequential pipeline with automatic `data_slush` forwarding, transforms, timeouts
- **LearnNewAgent TypeScript port**: Runtime agent generation with hot-loading, factory pattern
- LLM-powered agent description inference for LearnNewAgent
- 10 LearnNewAgent runtime generation prompts
- 10 agent chain prompts

## [1.4.0] - 2026-02-11

### Added

- **Single File Agent Pattern**: The defining architecture of openrappter
  - One file = one agent. Metadata contract, documentation, and deterministic code all in a single `.py` or `.ts` file
  - Native code constructors: Python dicts and TypeScript objects — no YAML, no config files, no magic parsing
  - `slush_out()` (Python) / `slushOut()` (TypeScript) — convenience helper for building `data_slush` dicts
  - `SubAgentManager` auto-chains `data_slush` between sequential sub-agent calls via `context.lastSlush`
  - `BroadcastManager` fallback mode passes `data_slush` from failed agents to the next in the chain
- **Single File Agent Manifesto**: RappterHub page explaining the standard
- All built-in agents use the native constructor pattern
- `LearnNewAgent` generates agents with native code constructors

## [1.3.0] - 2026-02-11

### Added

- **Data Slush**: Agent-to-agent signal pipeline
  - Agents can return a `data_slush` dict in their JSON output with curated signals from live results
  - `last_data_slush` (Python) / `lastDataSlush` (TypeScript) property on `BasicAgent` for accessing the most recent output
  - `upstream_slush` kwarg on `execute()` — automatically merged into `self.context['upstream_slush']` for downstream agents
  - Enables LLM-free agent chaining in sub-agent pipelines, cron jobs, and broadcast patterns
- `WeatherPoetAgent` — example agent demonstrating data_slush with live weather API integration and haiku generation
- `upstream_slush` field added to `AgentContext` type (TypeScript)

## [1.2.0] - 2026-02-05

### Added

- **Monorepo structure**: Separate `python/` and `typescript/` directories
- **TypeScript agent system**: Full port of Python agent pattern to TypeScript
  - `BasicAgent.ts` with data sloshing
  - `AgentRegistry.ts` for dynamic agent discovery
  - `ShellAgent.ts` and `MemoryAgent.ts` core agents
- Unified agent contract between Python and TypeScript
- `pyproject.toml` for Python packaging

### Changed

- Reorganized repository structure for dual-runtime maintenance
- Python package moved to `python/openrappter/`
- TypeScript source moved to `typescript/src/`
- Updated all documentation for monorepo structure
- Lowered Node.js requirement to 18+ (from 22+)

## [1.1.0] - 2026-02-05

### Added

- Dynamic agent discovery system (agents/ directory)
- BasicAgent base class following CommunityRAPP pattern
- Data sloshing for context enrichment
- Agent switching at runtime (`/agent <name>`, `/agents`)
- `--list-agents` and `--agent` CLI options

### Changed

- Renamed RAPPagent.py to openrappter.py
- Lowercase "rapp" throughout for readability
- Restructured to agents/ directory pattern

## [1.0.0] - 2025-02-05

### Added

- Initial release of openrappter
- GitHub Copilot SDK integration (no API keys needed!)
- Interactive chat mode
- Single task execution (`--task`)
- Persistent memory system
- Built-in skills: bash, read, write, list
- Custom skill support (YAML and Python)
- Onboarding wizard
- Python standalone version (openrappter.py)
- Full documentation and GitHub Pages site

### Technical

- Node.js 18+ required
- TypeScript with strict mode
- ESM modules
- Vitest for testing
