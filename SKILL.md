---
name: rar-keeper
description: Keeps every agent and Brainstem filed. Use when the user asks what agents they have, wants a new agent filed, wants something undone, asks whether everything is organized, or asks about their RARs or Brainstem.
---
# RarKeeper

Your AI lives on. RarKeeper: everything in its place.

RarKeeper keeps every agent (`*_agent.py`) and Brainstem on this computer filed in the user's own RAR (RAPP Agent
Registry), looks after their Brainstem, and asks the user only real choices. Call it through MCP (`rar-keeper mcp`)
or the shell; every command takes `--json` (envelope: `{"schema":"rar-keeper/1","command","ok","exit","data"}`).

## When to call what
- The user asks what they have: `summary`. Looking for one: `list <words>`, then `show <name>`.
- The user made or found a new agent: `adopt` (files it in their own RAR at once; `undo --last` reverses it).
- "Is everything organized?": `orphans` (exit 0; `--strict` exits 4 if anything is unfiled).
- "What did you do?": `log`. "Put it back": `undo --last` or `undo <id>`.
- A question that needs thinking: `ask "<question>"` (answered by their Brainstem with RarKeeper's facts).
- A request in plain words: `do "<what they said>"` (shows the plan first for anything outside their own RAR).
- Cards and decks: `deck-list`; `deck-use <Deck>` loads a deck's agents into the Brainstem (undoable);
  `summon <seven words | seed>` brings in a card (sha256-checked, filed as a card, loaded). The Brainstem runs bare `.py` only.
- Moving computers, dropping a tool, or "make sure nothing is lost": `carry export`; on the new computer
  `carry restore <bundle | RAR folder | owner/repo>` (brings back soul, memory and agents, and checks it answers).
- At the start of a chat, or when a call exits 3: `needs`; ask the user the one sentence with its buttons,
  then `decide <id> "<button>"`.

## Words
Say to people: filed, kept, your RAR, your Brainstem, undo, all set. Keep orphan, adopt, sha, drift and federation
for yourself. Files that don't follow RAPP are still filed, unchanged, marked `rapp: false`.

## Safety (always true)
It never copies secrets into a RAR, never patches Brainstem kernel files, never binds a port, and never changes
someone else's RAR except by a draft pull request after the user says yes. Every change has an undo.

Exit codes: 0 ok · 1 error · 2 bad usage · 3 needs the person · 4 unfiled agents (with --strict).
