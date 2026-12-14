# RarKeeper, for AI agents

Your AI lives on. RarKeeper: everything in its place.

RarKeeper (`rar-keeper`) keeps every RAPP agent (`*_agent.py`) and Brainstem on the user's computer filed in their own
RAR (RAPP Agent Registry), runs their global Brainstem, and carries their AI between computers. The user's home RAR **is** their AI (soul, agents, memory as RAPP files they own); `carry` moves the whole of it. It is headless and
AI-first: call it as an MCP server (`rar-keeper mcp`, stdio) or from the shell with `--json`.

## Calling it
- Envelope (every command with `--json`): `{"schema":"rar-keeper/1","command":"…","ok":bool,"exit":n,"data":{…}}`.
- Exit codes: 0 ok · 1 error · 2 bad usage · 3 needs the person (see `needs`) · 4 unfiled agents (`--strict`).
- Discover everything: `rar-keeper help --json`. The full contract is `contracts/rar-keeper.v1.json`.
- Unknown words print help and exit 0. `--dry-run` changes nothing and shows what would change.

## When to use what
- What does the user have? `summary`; find one with `list <words>` / `show <name>`.
- New or found agent: `adopt` (files into the user's own RAR at once; a RAR they don't own gets a draft PR only).
- Is everything filed? `orphans` ("orphans" = agents in no RAR). Undo anything: `log`, then `undo <id>` or `undo --last`.
- Thinking questions: `ask "<question>"`; plain requests: `do "<request>"` (shows the plan before acting outside the
  user's own RAR).
- Cards and decks: `deck-list`; `deck-use <Deck>` loads a deck's agents into the Brainstem (undoable);
  `summon <seven words | seed>` brings in a card (sha256-checked, filed as a card, loaded). The Brainstem runs bare `.py` only.
- Moving or dropping a tool: `carry export`, then `carry restore <bundle | RAR folder | owner/repo>`.
- Start of a chat or any exit 3: `needs`; ask the user its one sentence with its buttons, then `decide <id> <button>`.
- Brainstem: `brainstem status|ensure|start|stop|restart|update --check|backup`.

## Rules it keeps (so you can rely on them)
- Files are copied unchanged; originals are never moved or deleted. Non-RAPP files are filed as is, marked `rapp: false`.
- Never copies secrets. Never patches Brainstem kernel files. Never binds a port.
- Never publishes to a public RAR; filing into a RAR the user doesn't own only opens a draft pull request.
- `disconnect` restores every AI config byte for byte.

## Talking to the user
Use their words: filed, kept, your RAR, your Brainstem, undo, all set. Keep orphan, sha, drift and federation for yourself.

## Working on this repo
`cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`, then `python3 tests/parity.py`,
`python3 scripts/contract.py --check`, `python3 scripts/brand_lint.py --binary target/debug/rar-keeper`,
`python3 scripts/privacy_check.py`. Never name products built on top of RarKeeper anywhere in this repo (LAYERS.md).
