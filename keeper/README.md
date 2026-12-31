RAR Keeper is now part of OpenRappter. Use it through `openrappter keeper`.

# Your AI lives on.

**RarKeeper. Everything in its place.**

```sh
curl -fsSL https://kody-w.github.io/rar-keeper/install.sh | sh
```

One command and you have RarKeeper plus your own Brainstem. It ends with one line:
`All set. Your AI lives on. Everything is in its place.`

On Windows (PowerShell): `irm https://kody-w.github.io/rar-keeper/install.ps1 | iex`

## What it does

Your home RAR is your AI: its soul, its agents and its memory, in open RAPP files you own.

- **Files every agent.** Any agent made or found on this computer goes into your RAR (your own registry of agents),
  copied exactly as it is. Every filing is in `rar-keeper log` and can be undone.
- **Looks after your Brainstem.** It sets one up if you don't have one, starts it at login, brings it back if it stops,
  backs it up every day (never secrets), and updates it only with a backup and a way back.
- **Takes your AI with you.** `rar-keeper carry export` makes one bundle of your whole RAR plus your soul, memory, agents
  and rappters. `rar-keeper carry restore` brings it back on any computer and checks it answers. Your RAR alone is enough
  too, except for the rappters.
- **Works with the AIs you already use.** `rar-keeper connect` adds it to Copilot, Claude, Codex, Gemini, Cursor,
  Windsurf and any other MCP app it finds. `rar-keeper disconnect` puts their settings back exactly as they were.

You don't have to do anything else. It only asks when something truly needs you.

## Commands

| Say | Does |
|---|---|
| `rar-keeper` | What's in your RARs and what changed |
| `rar-keeper orphans` | Every Brainstem and agent here, and which aren't filed yet |
| `rar-keeper adopt` | File them now (into your own RAR; for a RAR you don't own, a draft pull request) |
| `rar-keeper undo --last` | Put back the last thing it did |
| `rar-keeper ask "…"` | Ask your Brainstem, with RarKeeper's facts attached |
| `rar-keeper carry export` / `carry restore <bundle or RAR>` | Take your AI to another computer |
| `rar-keeper deck list` / `deck use <Deck>` | Your cards and decks; load a deck into your Brainstem (undo any time) |
| `rar-keeper summon <seven words>` | Bring in a card: checked, filed in your RAR, loaded |
| `rar-keeper connect --dry-run` | Show exactly what it would add to your AIs' settings |
| `rar-keeper doctor` | Is everything all set? |
| `rar-keeper help` | Everything else |

Every command takes `--json` for AIs and scripts. "Orphans" are agents that aren't in any RAR yet; filing them makes
them safe. Filing into a RAR someone else owns only ever opens a **draft** pull request for them to merge.

## Without the installer

```sh
cargo install --git https://github.com/kody-w/rar-keeper
rar-keeper init
```

## For AIs and developers

- [AGENTS.md](AGENTS.md): how an AI should use RarKeeper. [llms.txt](llms.txt): the short version.
- `rar-keeper mcp` is an MCP server over stdio with every command as a tool.
- Contracts: [rar-keeper.v1.json](contracts/rar-keeper.v1.json) (CLI, exit codes, MCP),
  [brainstem-api.v1.md](contracts/brainstem-api.v1.md), [rapp.v1.md](contracts/rapp.v1.md).
- How the pieces fit: [LAYERS.md](LAYERS.md). Spec: [PRODUCT.md](PRODUCT.md). Goals: [NORTHSTAR.md](NORTHSTAR.md).

Built on Brainstem · speaks RAPP. MIT licensed.
