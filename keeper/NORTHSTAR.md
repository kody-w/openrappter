# RarKeeper north star

> **Nobody ever organizes their agents by hand again.**
>
> RarKeeper is built on Brainstem, which is built on RAPP. With those two below it, RarKeeper is a complete product.

Everything we build is measured against this one picture. If a change doesn't move us toward it, it waits.

## The picture: Maya's first week
**Minute 0.** Maya has never heard of a Brainstem. A friend sends her one line:
```
curl -fsSL https://kody-w.github.io/rar-keeper/install.sh | sh
```
**Minute 2.** Her terminal says:
```
All set. Your Brainstem is running and 4 agents are filed in your RAR.
I connected Claude Code and Copilot, so you can just ask them. I'll keep it that way.
```
She closes the terminal and never opens RarKeeper again.

**Day 2.** She asks Claude Code to write a weather agent. Thirty seconds later RarKeeper has filed it in her RAR.
Claude mentions it in passing: "Saved and filed. RarKeeper has it."

**Day 4.** Her Brainstem crashes while she's at lunch. It's back before she returns. Nothing tells her, because nothing needs her.

**Day 6.** She says to Copilot: "share my weather agent with the team." Copilot shows one line:
*Share weather_agent with the team RAR?* **[Share]** **[Keep it private]**. She taps Share, and a draft PR is opened for her.

**Day 7.** A new Brainstem release comes out. RarKeeper backs up hers, upgrades it, checks it answers, and keeps it.
Had the check failed, it would have rolled back on its own.

**A year later.** Maya gets a new laptop and switches AI tools. One line restores her whole AI from her RAR: same agents, same memory, same answers.

**Week 1 total:** Maya spent 0 minutes organizing and made 1 decision. Every agent she has lives in a RAR.

## Measures (shown in `rar-keeper doctor --json` and in CI)
| Measure | Target |
|---|---|
| Agents on the computer not in any RAR | **0** after 60 seconds |
| Minutes a user spends organizing | **0** |
| Time from install to an answering Brainstem | **under 3 minutes** |
| Brainstem downtime after a crash | **under 2 minutes** |
| Questions asked per week | **only real choices**; target ≤ 1 |
| Changes without an undo | **0** |
| Secrets ever copied into a RAR | **0**, enforced by a CI gate |

## Principles (in order: when two conflict, the higher one wins)
0. **Your AI lives on.** Your home RAR *is* your AI: its soul, agents and memory, in open RAPP files you own. It moves with you.
1. **Do it, then say so.** Act on the user's own things and leave a receipt and an undo. Ask only before touching someone else's things.
2. **The AI is the interface.** People talk to their AI; the AI talks to RarKeeper. RarKeeper has no app to open.
3. **Never leave anything orphaned.** That covers agents, Brainstems, RARs and RarKeeper itself (it updates itself).
4. **Build around, never inside.** Brainstem and other people's RARs are used through their front doors: the official installer, draft PRs and public APIs.
5. **Boring and safe.** One binary, no telemetry, no secrets, everything logged, and every change reversible.

## Surfaces, in priority order
1. **The user's AI**, over MCP: Copilot, Claude, Codex, Gemini, Cursor, Brainstem, and any app built on RarKeeper.
2. **One line of terminal output** at install, then silence.
3. **Any app built on RarKeeper** that wants to show it richly, through its MCP and `needs` queue.
4. **The CLI**, for AIs and power users. Everything is `--json`.

## Not now
Accounts, cloud sync, a web dashboard, a marketplace, analytics, and editing agents' code.
