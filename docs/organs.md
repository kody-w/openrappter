# OpenRappter organ map

Commands below use the TypeScript CLI unless marked otherwise. Ports are TCP
unless noted. The two LAN features are independent: pairing for messages does
not authorize tasks, and pairing for tasks does not share a mailbox.

| Organ | Job and source | Command or entry point | Default port | State today |
| --- | --- | --- | --- | --- |
| Brainstem (Grail) | Runs agents and keeps Copilot signed in. [First install](../install.sh), [keepalive](../typescript/src/infra/brainstem-keepalive.ts), [Keeper integration](../keeper/src/brainstem.rs) | `curl http://127.0.0.1:7071/health` | Loopback 7071 | Unmodified external kernel in `~/.brainstem`. Shell installer checks a pinned installer on first use. Gateway checks once a minute and backs off on failure. |
| Gateway | Local UI, RPCs and events in [gateway](../typescript/src/gateway/) | `openrappter --daemon` | Loopback 18790 | Built in; not the LAN listener. |
| [LAN peers](lan.md) | Discovery, pairing and approved remote tasks in [lan](../typescript/src/lan/) | `openrappter lan on`, restart gateway, then `openrappter pair` | 18791; Bonjour UDP 5353 | Off by default. TypeScript only. |
| [Hatch](hatch.md) | Pinned peer messaging, not task execution. [Agent and supervisor](../organs/hatch/), [CLI](../typescript/src/cli/hatch.ts) | `openrappter hatch install`, then `openrappter hatch up` | Private IPv4 8443 | Vendored; service is opt-in, separate from the gateway. |
| [RAR Keeper](../keeper/) | Files agents, loads a species from a deck, carries an AI and its memory between machines. [CLI bridge](../typescript/src/cli/keeper.ts) | `openrappter keeper help`, `openrappter deck use Genesis`, `openrappter carry export` | No extra port; uses 7071 | In tree; needs the Rust binary. |
| Table | Side-by-side Brainstems for models or parts of life. Clones have their own memory and share the global sign-in. | `openrappter table status\|up\|down\|ask\|race\|route\|clone` (`organs/table/`) | 7201-7222 | In OpenRappter. Config `~/.openrappter/table.json` (made from the shipped default); homes `~/.rapp-table/homes`. Windows homes not yet supported (token link). |
| [Ask-first cards](needs.md) | Requests and answers in `needs/`; [Python CLI](../python/openrappter/needs.py), [gateway library](../typescript/src/needs/) | `openrappter needs list` (Python) | None; optional RPC over 18790 | Files work offline; first answer wins. |
| [Setup page](setup/index.html) | Gives a coding assistant the consent, install, sign-in and reply checks | [Open setup](https://kody-w.github.io/openrappter/setup/) | HTTPS 443 | Static page; no local service. |
| Installers | Install the runtime and CLI: [shell](../install.sh), [PowerShell](../install.ps1) | `bash install.sh` or `.\install.ps1` | No installer listener | Shell offers global Brainstem setup (`--no-brainstem` skips it). PowerShell's gateway startup is not the Grail install step. |

Brainstem's kernel is `~/.brainstem/src/rapp_brainstem`. Hatch and
[Absorb](absorb.md) resolve `AGENTS_PATH` in its `.env` relative to
that directory, defaulting to `agents/`. Absorb stays inside the
Brainstem tree and does not follow links. A single-file agent declares
a `BasicAgent` subclass with metadata, as in
[Hatch](../organs/hatch/hatch_agent.py); a filename alone isn't enough.
Recovery copies are inventory, not a request to reload the kernel.

Design rule for every organ: [remote-first](remote-first.md).

## Hatch pull

With sync on, each side checks in about every 30 seconds. Alongside normal
push, `POST /v1/messages/pull` asks for up to eight pending messages over
the same mutually authenticated, pinned TLS connection. The certificate
selects the mailbox. The caller stores messages locally and sends their IDs
on its next check-in. A lost receipt causes a retry, not a second copy.
`openrappter hatch history <peer>` marks incoming turns `pushed` or
`collected`. Revoking a pin cuts off both paths.

Only one side needs to accept inbound connections. Old listeners still take
ordinary pushes, but an old organ cannot collect or answer pulls. **Update
the organ once on both ends**: with the updated CLI, run `openrappter hatch down`,
`openrappter hatch install`, then `openrappter hatch up`. Install replaces
only the known previous version and keeps identity, pairings and messages.
For a standalone Brainstem, replace the verified agent file and restart
the process running sync. Updating just the sender won't fix an old receiver.
