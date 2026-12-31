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
raptr absorb scan Studio
raptr --list-agents
raptr absorb where Rain
raptr --task "Ask Rain for tomorrow's forecast" --on Studio
```

Scan records a private inventory and comparison, not code. Omit the peer
to check all pairings. A pull-only peer may show its last check-in.
`agent:rain_agent.js on Studio` means the file is there, not here.
`where` looks up names; it doesn't choose a destination or run a task.
The remote task still uses Studio's own approval and agent matching.
The remote chat prompt mentions this lookup, not peer-supplied text.

The agents and skills that lie all over a computer, outside `~/.openrappter`, are found and shared by [the estate](estate.md) instead.

## Safekept bodies

When `--join` finds a [living checkout](hive-protocol.md#3-arriving-at-a-machine), the new pack home
records its path in `absorb.repos` in `config.json`. A `repo:openrappter` holding advertises the
installation snapshot: how many commits were local and whether there was unsaved work. The path,
file names, stash list and bundle stay local. The card offers use in place or deferral; even `auto fold`
cannot fetch this older checkout or write refs into it. Run `openrappter-pack doctor` to find both homes and the safekeeping folder.

## Decide once on the phone

By default one [needs card](needs.md) goes through the machine's notifier
or configured relay for a changed inventory with missing, transferable items:

> RAPPTER-2 holds 7 things this machine lacks
>
> Run peer code here?<br>
> 5 agents<br>
> 2 skills<br>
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
raptr absorb auto ask
raptr absorb auto off
raptr absorb auto fold
```

`absorb.auto` in local `config.json` applies to **all paired peers** on
this machine. `off` keeps discovery but stops cards and folds. `fold`
pre-approves missing code and on-demand merit selections. Use it only if you trust every paired machine
to run code as you. A matching hash proves integrity, not safety.

## Brainstem, workspace and memory

```sh
raptr absorb scan RAPPTER-2
raptr --task "brainstem-agent:rain_agent.py Forecast for tomorrow?" --on RAPPTER-2
raptr absorb fold RAPPTER-2 --only brainstem-agent:rain_agent.py
raptr absorb fold RAPPTER-2 --only workspace-doc:SOUL.md
raptr absorb fold RAPPTER-2 --only memory-store:memory.json
```

**Brainstem agents** default to use there. After the usual remote task
approval the named machine asks its own Brainstem on loopback, in a new
session. Scan reads the [organ's agents directory](organs.md) first, then
other agent and recovery folders under `~/.brainstem`. It looks for a
`BasicAgent` declaration with metadata without importing Python. Tests,
virtual environments, worktrees, hidden folders and dependencies stay out.
Copies count once on the card. For example, “context_memory_agent.py:
3 versions, all available” means three hashes, not three installs.
Select a name explicitly to bring its versions over. A single new agent
goes in the local agents directory; multiple versions stay beside one
another until `absorb use`. Without a local Brainstem, approved files stay
inactive under `~/.openrappter/absorb/held/`. Scan and fold never start Python.

**Workspace docs** are `SOUL.md`, `IDENTITY.md`, `USER.md` and
`BOOTSTRAP.md`. Even if you have no original, a fold writes a side copy
like `workspace/SOUL.md@<short-hash>/SOUL.md`. Review them yourself or with your
assistant. Only `absorb use SOUL.md@<short-hash>` changes which version
OpenRappter reads; it doesn't edit the original.

**Memory stores** are `memory.json` and `sessions.json`. Scan shows only
name, size and entry count, never entries or excerpts. As with other
holdings the inventory uses a digest and copy count. Identical stores
count once. Neither the normal card nor automatic folding includes them.
Choose one peer and one store with `--only`. The holding machine asks
“Copy RAPPTER-2's memories (N entries) to this machine?” and names the
destination. It checks the answer against that pairing, request, name and
hash before sending anything, including on pull-only connections. The
copy lands at `memory.json@<short-hash>/memory.json` (likewise for
sessions), never merged, loaded automatically or passed along.

## Different copies are by design

> you encountering different out of sync stuff on one repo is by design and needs to be considered using this pattern above
>
> It should feel like seamless flocks ...
>
> Kody, December 21, 2026

The Git install is included automatically. Add other checkouts individually
on each machine. `absorb.repos` in local `config.json` starts empty unless the installer registered a safekept body.

```sh
raptr absorb repos discover
raptr absorb repos add ~/work/weather
raptr absorb scan Studio
raptr absorb fold Studio --only repo:weather@0123456789ab
raptr absorb fold Studio --only repo:weather@0123456789ab:wip
```

`repos discover` looks only at immediate child directories of your home.
It shows checkout names and normalized origins, not branch or file data.
The add card covers that exact list. Run discovery again or wait for a
scan to apply the answer. Discovery alone adds nothing to peer listings.

Adding a repository is separate from permission to copy. Each machine
starts with an empty `absorb.owners` list, including for OpenRappter
itself. For each new origin owner, scan asks:

> Absorb material from team?
>
> 1. Yes, fold and spread
> 2. Use it there only
> 3. Never

Only the first answer allows transfer on that machine. The other two
are remembered in `absorb.inPlace` and `absorb.never`; the latter also
hides local material from peers. The rule follows files inside checkouts
and received versions across hops. A peer can't override it with `auto`
or a direct fetch.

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
choices with `raptr absorb where rain_agent.js`, then select one
with `raptr absorb use rain_agent.js@0123456789ab`. The choice
applies at discovery, without rewriting the original file.

## Collapse on merit

```sh
raptr absorb versions rain_agent.js
raptr absorb collapse rain_agent.js --plan
raptr absorb collapse rain_agent.js --judge "node ./weather-check.cjs"
raptr absorb collapse rain_agent.js --reconsider
```

Collapse is on demand, for agent files only. Use the exact holding name.
`versions` shows the last scores, sources, copy counts and active selection.
Pack counts distinct hashes, not routes. Scan first to refresh the paired
list. A permitted peer-only version is fetched over the pinned connection
and verified against that list. It stays in scratch unless selected. An
unreachable source or changed hash stops the comparison. Use-there-only
material isn't fetched. Undeclared same-name Brainstem recovery files are
listed but never transferred or promoted.

`--plan` only reports. Otherwise a unique best must score **strictly more**
than the current score plus `absorb.margin` (nonnegative, default `0`).
An ineligible version has no score. Equal leaders leave the selection
alone. Neither age, location, file size nor copy count breaks a tie.
`absorb use` records an `owner-pick` even for the already active hash.
Only `--reconsider` lets a collapse replace it. No original is moved or
rewritten. The new view applies on the next discovery.

One needs card offers **Use it**, **Keep mine**, **Show why**. Its context
compares the scores and margin. Only the first answer changes the view;
it checks the holdings and pairing again. `absorb.auto: "fold"` approves
in advance except for large files; `"off"` records scores only. The private
`absorb/choices-*.json` journals record scores, notes, judge fingerprint,
proposal and decision. `absorb log` summarizes them alongside checkpoints.

### Judge contract (v1)

`--judge` is an executable followed by arguments, not a shell program.
Quote whole arguments with single or double quotes. No pipes, substitutions
or globbing. Use a self-contained executable or script. Existing file
arguments are copied to scratch; the SHA-256 fingerprint covers command
text, executable, file arguments and built-in judge/runtime code. Use
`node ./check.cjs` for CommonJS. Don't put credentials in commands or files.

* One invocation per distinct candidate. The **last argument** is the
  absolute path of its disposable copy. `ABSORB_COPIES` is the decimal
  copy count across holdings. A custom judge can use it as evidence.
* Each invocation gets a fresh working directory, temporary home, clean
  environment, no network, five seconds and 64 KiB of stdout. macOS uses
  `sandbox-exec`; Linux requires `/usr/bin/bwrap` with namespaces enabled.
  No unsandboxed fallback. Agents get no user credentials or dependencies.
* Exit 0 accepts, with score 0 unless the last nonempty stdout line is
  `SCORE: <finite decimal number>` (exponents allowed). Higher wins.
  An optional single-line JSON object `{"notes":"passed 9 of 10"}` can
  precede it. Nonzero with stdout rejects that candidate. Nonzero **without**
  stdout, a malformed score, timeout or unavailable sandbox means **unable
  to judge**: stop without selecting. Stderr alone isn't a verdict.

The default needs no service or LLM. A child imports the JS `createAgent`
factory or Python `BasicAgent` subclass, constructs it and checks `perform`.
The parent validates matching nonempty names, description, object parameters,
property types and required keys. A `selftest` on the instance or module
must not throw or return false. Sibling `name.test.js`, `name.test.mjs`,
`test_name.py` or `name_test.py` files run with Node or Python unittest.
For remote agents only separately listed, transferable tests are available.
These checks are a floor even with an external score. A filename alone
earns nothing. Passing earns 6 points, plus 0.5 for the description, up to
0.5 proportional to documented parameters and 1 for passing a hook or tests.
This is evidence of loadability, **not** proof that code is safe to run.

### Your life is the test

For an agent grown here (a file in `agents/`, not a built-in one) OpenRappter remembers the last ten different calls that
worked, and tries every version on them, each in the same sandbox. A version that breaks on one loses 2 points: more than tests
and documentation can earn. Without a past, or when nothing breaks, the score is as before. A `--judge` of your own decides alone.

- Kept in `life/<agent file>.jsonl` in the OpenRappter home, readable by you only. It is not a holding, so no other machine can
  list or fetch it. Only what was asked is kept, never the answer; nothing over 4 KB, and nothing that looks like a key.
  Keys are known by common English words and by the shape of well-known ones, so a password in another language or a bare code can
  get through. Deleting the agent, or the file, forgets it here; a backup made before still has it.
- "Breaks" means a fault of its own, such as calling something that is not there. A version that says it could not do it loses
  nothing. Too slow is not counted.
- An agent that reaches outside itself (files, the network, other programs, most modules) is not tried: the sandbox has none of
  that, and a version that pretends must not beat one that stumbles there. The text is what is looked at, comments included, so a
  version can go untried for a word in a comment.
- So it finds a version that crashes, among agents that work by themselves. It cannot tell whether an answer was right, or whether it was made up.

## Bring your own collapser

No mutation engine is included. Set `absorb.collapser` in `config.json` to
a command such as `node /path/to/combine.cjs`. With at least two eligible
inputs it runs once under the same isolation and limits. It reads one JSON
object on stdin: `{"paths":["…","…"],"judge":"default","output":"…"}`.
`paths` are disposable absolute file paths in hash order, `judge` is the
supplied command string or `default`, and `output` is an initially absent
file path. Exit 0 without writing it to decline. Otherwise write **one**
regular agent file there and exit 0. A nonzero exit stops collapse.

New bytes must pass the holding checks. OpenRappter judges the child
independently with the same judge, not a score supplied by the collapser.
It keeps a distinct child beside its parents even if outscored, with
`welded-from` (parent SHA-256s), `by` and the command fingerprint in its
checkpoint. A pending proposal keeps the child in the private journal
until approval. Plans install nothing. Different owners' material cannot
be combined into one transferable child.

## Fold and restore

```sh
raptr absorb fold Studio --only agent:rain_agent.js skill:weather
raptr absorb fold Studio
raptr absorb log
raptr absorb restore
raptr absorb restore <id>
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

What you took back is remembered for good in `absorb/taken-back.json`, by kind and name. A later version of it, offered
by a member or winning a collapse, waits for you: neither the pack nor auto-approve nor a stand-in you named says yes to it (with `absorb.auto: "fold"` nothing asks). A fold that only
failed to install isn't a no and isn't on that list. If the file can't be read, everything waits for you until you
repair or remove it; `restore` still works, and the file is never written over.

## What travels

Only paired, pinned HTTPS peers with the directional bearer can ask.
`peer.hello` and `peer.pull` exchange a list digest. `peer.holdings`
returns `{items, digest, facts}` and can carry the caller's list as
`offer`. Facts are OS, architecture, CPU count, memory GB and a boolean
for a local Copilot sign-in file, not a live token check. Each item has
kind, name, description (200 characters maximum), SHA-256 and byte size.
Organs in the install are presence markers only.
[Workbenches](side-by-side.md) share declarations only, never a fetchable payload.

`peer.fetch {kind,name,sha256}` returns `{bytes}` for a single file,
or `{files}` mapping relative skill paths to base64 bytes. Memory
additionally requires the ticket from the dedicated card exchange.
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
and files that speak of a password or a token are excluded. A file with
a key of a known shape in it, such as one for Slack or Google, is used in
place: it works where it is and is not copied, and one that an older version
still offers is left out of the fold. Don't embed secrets
in code: pattern checks cannot recognize arbitrary private text.
Single files above 1 MiB get a separate **Large** line and require a
card even in automatic mode. The hard transfer limit is 5 MiB. Skills
are limited to 512 files, 1 MiB per file and 5 MiB total. Items beyond
these limits stay there. [Pack](pack.md) shows counts by kind and state,
not file contents, hashes or card text.

## Where the inventory comes from

A running gateway scans its holdings in the background (a worker thread, one scan at a time) and answers `peer.hello`
and `peer.pull` from the last finished scan. A scan runs at start, after anything OpenRappter itself changes (a fold,
an undo, a version pick), and otherwise every 15 seconds or five times the last scan's duration, whichever is longer.
Something you add by hand is seen on the next scan. Before the first scan ends the gateway answers with no digest,
which members read as "holdings unknown". `peer.holdings` and a fold wait for a current scan without holding up other
requests. The CLI scans inline, so `raptr absorb scan` always reads the disk.

`raptr doctor` reports the last scan time and any stall over one second in the last hour.
A stall is named after what ran for most of the time the gateway did not answer: `check-in` when a check-in was in
progress, otherwise `between check-ins`. What is running when the stall is reported, just after, does not count.
On macOS and Windows, whose clocks run on during sleep, the time the system says it slept is taken off (on Windows for
gaps of five seconds or more, from a minute after the gateway started). A gateway that
was starved or stopped while the machine was awake still counts as stalled.
