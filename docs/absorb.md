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

## Safekept bodies

When `--join` finds a [living checkout](hive-protocol.md#3-arriving-at-a-machine), the new pack home
records its path in `absorb.repos` in `config.json`. A `repo:openrappter` holding advertises the
installation snapshot: how many commits were local and whether there was unsaved work. The path,
file names, stash list and bundle stay local. The card offers use in place or deferral; even `auto fold`
cannot fetch this older checkout or write refs into it. Run `openrappter-pack doctor` to find both homes and the safekeeping folder.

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

## Different copies are by design

> you encountering different out of sync stuff on one repo is by design and needs to be considered using this pattern above
>
> It should feel like seamless flocks ...
>
> Kody, December 21, 2026

The Git install is included automatically. Add other checkouts individually
on each machine. `absorb.repos` in local `config.json` starts empty unless the installer registered a safekept body.

```sh
openrappter absorb repos add ~/work/weather
openrappter absorb scan Studio
openrappter absorb fold Studio --only repo:weather@0123456789ab
openrappter absorb fold Studio --only repo:weather@0123456789ab:wip
```

Use the checkout ID from scan. A match needs the same root commit and
normalized origin. SSH and HTTPS use the same host/project name; user
information, query, fragment and `.git` are left out. Local origins are
hashed. A checkout ID is the first 12 hex digits of the SHA-256 of the
canonical local path, not the path itself.

Scan compares reachable commit IDs and local branch tips, lists branches
unique to each side and reports divergence and work counts. For example:
“RAPPTER-2's copy of openrappter has 3 commits and unsaved work this machine
lacks”. Holdings include HEAD, current branch and stash count, not stash
contents, working files or file names.

Fold verifies a Git bundle and creates only new refs under
`refs/absorbed/<callsign>/<checkout>/<branch>`. An existing tip stays
available when a new one arrives. Unsaved work requires its own explicit
`:wip` selection, even in auto mode. The peer uses a private index to
snapshot staged and working bytes; the result lands at
`refs/absorbed/<callsign>/wip`. Neither checkout switches branches.
Restore removes the journaled refs only if their tips still match.

The Git installers keep local history at `refs/absorbed/local/<timestamp>`
and staged and working bytes at the matching `-wip` ref. Only a safe
fast-forward updates the active copy. Otherwise the fetched history stays
beside it. A complete folder missing only `.git` is adopted in place.

## The hive

> this is how the distributed rappter pack hive will work
>
> duplicates collapse is literally a wave becoming a particle when desired to our advantage
>
> Kody, December 21, 2026

There is no master copy. If A pairs with B and B pairs with C, A can
receive C's agent, skill or repo refs **from C via B**. The journal and
holdings retain the original call sign and pin and the last hop's call
sign and pin. A trusts its connection to B; B reports C's provenance.
Items aren't offered back to their source. SHA-256 identifies the item
across routes, including a “Not now” decision on this machine.

Holdings show one entry per hash with a `copies` count. The view does
not move or remove the originals. Two contents under one name mean
**2 versions, both available**. An explicit fold stores another version
at `<name>@<short-hash>` without switching the active one. List the
choices with `openrappter absorb where rain_agent.js`, then select one
with `openrappter absorb use rain_agent.js@0123456789ab`. The choice
applies at discovery, without rewriting the original file.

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
No dependencies are installed.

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
Skills hash sorted path/content-hash pairs. Repo requests can include
known commit IDs so a bundle need not carry shared history. Bundles are
capped at 5 MiB, SHA-256 checked, verified with `git bundle verify` and
checked against the approved tips. A receiver that can't call
back sends `want` in the pull response. The caller posts `peer.delivery`
with the checkpoint ID and verified-against-the-list payloads. Requests
are rate limited; batches carry at most eight items and 5 MiB.

Only offer repositories whose history and work are shareable with paired
machines. A work snapshot includes non-ignored untracked files, excluding
loose runtime records when the checkout is also the private home. Git history and work
snapshots are not secret-scanned. For `agents/` and `skills/`, no home
backup, config, credentials, tokens, peer records, memory, environment
or logs are requested. Hidden and private paths, links, unsafe paths
and recognizable embedded secrets are excluded. Don't embed secrets
in code: pattern checks cannot recognize arbitrary private text.
Files over 1 MiB and skills over 5 MiB or 512 files are marked
`too large`, never fetched. [Pack](pack.md) shows counts and state,
not file contents, hashes or card text.
