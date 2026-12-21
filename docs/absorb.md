# Absorb

> I purposely kept different parts on different machines so when it grows into that one it should be smart
> enough to absorb all of that new stuff right away that it didn't have before.
>
> Kody, December 21, 2026

[Pairing](lan.md) connects the machines. Absorb tells each one what the
other can do. Keep both TypeScript gateways running. They compare holdings
after pairing or joining and check for changes every 30 seconds. One
outbound connection is enough.

## Scan and use in place

```sh
openrappter absorb scan Studio
openrappter --list-agents
openrappter absorb where Rain
openrappter --task "Ask Rain for tomorrow's forecast" --on Studio
```

Scan records a private inventory and comparison, not code. Omit the peer
to check all pairings. A pull-only peer may show its last check-in.
`agent:rain_agent.js on Studio` means the file is there, not here.
`where` looks up names; it doesn't choose a destination or run a task.
The remote task still uses Studio's own approval and agent matching.
The remote chat prompt mentions this lookup, not peer-supplied text.

## Different copies are by design

When `--join` finds a [living checkout](hive-protocol.md#3-arriving-at-a-machine), the new pack home
records its path in `absorb.repos` in `config.json`. A `repo:openrappter` holding advertises the
installation snapshot: how many commits were local and whether there was unsaved work. The path,
file names, stash list and bundle stay local. The card offers use in place or deferral; even `auto fold`
cannot fetch a checkout. Run `openrappter-pack doctor` to find both homes and the safekeeping folder.

## Decide once on the phone

By default one [needs card](needs.md) goes through the machine's notifier
or configured relay for a changed inventory with missing, transferable items:

> RAPPTER-2 holds 7 things this machine lacks (5 agents, 2 skills)
>
> Run peer code here?<br>
> agent:rain_agent.js<br>
> skill:weather
>
> 1. Absorb them
> 2. Just use them there
> 3. Not now

The preview shows up to 12 names. Scan for the full list. The first choice
approves that selection and its hashes, not future changes. The gateway
processes answers at check-in. The second records remote use; the third
defers. Neither installs anything. To reconsider, request a fold.

```sh
openrappter absorb auto ask
openrappter absorb auto off
openrappter absorb auto fold
```

`absorb.auto` in local `config.json` applies to **all paired peers** on
this machine. `off` keeps discovery but stops cards and folds. `fold`
pre-approves missing code. Use it only if you trust every paired machine
to run code as you. A matching hash proves integrity, not safety.

## Fold and restore

```sh
openrappter absorb fold Studio --only agent:rain_agent.js skill:weather
openrappter absorb fold Studio
openrappter absorb log
openrappter absorb restore
openrappter absorb restore <id>
```

Even an explicit fold needs approval or `auto fold`. A fold starts a
private journal under `~/.openrappter/absorb/checkpoints/<id>/` before
fetching. Both ends check SHA-256. JavaScript agents use the existing
`createAgent` factory loader; Python files are installed, not executed
by Node. Skills go into `skills/` and its `openrappter-skills.lock`.
No dependencies are installed. Same kind and name but different bytes
means **differs**. Only an explicit fold takes that copy, beside the
original as `<name>.from-<callsign>`, without activating it.

Restore defaults to the latest active checkpoint. It removes the added
files and empty directories and puts the previous lock bytes back. It
refuses to erase edited files or overwrite a newer lock; restore newer
skill folds first. A restored inventory stays deferred until it changes
or you explicitly fold again. Restore cannot reverse side effects of
code that has already run.

## What travels

Only paired, pinned HTTPS peers with the directional bearer can ask.
`peer.hello` and `peer.pull` exchange a list digest. `peer.holdings`
returns `{items, digest, facts}` and can carry the caller's list as
`offer`. Facts are OS, architecture, CPU count, memory GB and a boolean
for a local Copilot sign-in file, not a live token check. Each item has
kind, name, description (200 characters maximum), SHA-256 and byte size.
Organs in the install are presence markers only.

`peer.fetch {kind,name,sha256}` returns `{bytes}` for a user `.js` or
`.py` agent, or `{files}` mapping relative skill paths to base64 bytes.
Skills hash sorted path/content-hash pairs. A receiver that can't call
back sends `want` in the pull response. The caller posts `peer.delivery`
with the checkpoint ID and verified-against-the-list payloads. Requests
are rate limited; batches carry at most eight items and 5 MiB.

Only publish shareable code under `agents/` and `skills/`. No home
backup, config, credentials, tokens, peer records, memory, environment
or logs are requested. Hidden and private paths, links, unsafe paths
and recognizable embedded secrets are excluded. Don't embed secrets
in code: pattern checks cannot recognize arbitrary private text.
Files over 1 MiB and skills over 5 MiB or 512 files are marked
`too large`, never fetched. [Pack](pack.md) shows counts and state,
not file contents, hashes or card text.
