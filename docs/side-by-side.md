# Side by side

> even across Claude code chats collaborating in this hive actively it is by design and should be able to work side by side in a healthy manner using this approach without issues
>
> Kody, December 21, 2026

## Before touching files

Open a bench in your own worktree. Read the lines **before** the ID.
If another worker is covering the same files, divide the work first.
An overlap is information, not a stop sign.

```sh
raptr bench open --who "claude: pack view" --intent "Show active workers"
raptr bench list --all
raptr bench beat <id>
```

`--repo <path>` selects another checkout. The last line is the ID.
The scan matches [Absorb](absorb.md) root commit and normalized origin.
It compares names since the merge base, including local work in progress.
For a peer, it uses the branch tip in the last inventory if the objects
are here. Unknown means there isn't enough information, not a clear path.
No fetch, branch switch or merge is needed.

Beat more often than every 30 minutes. After that the bench shows as
**quiet**, still available. `list` reads this home. `--all` and
[Pack](pack.md) include the last check-in from each paired machine.
The shared declaration contains the ID, worker, machine, repo identity,
branch, home-relative worktree, intent (up to 200 characters), start
and heartbeat. Keep these fields public to your pack. File names from
the comparison, work bytes, close notes and leases stay local.

For work on this repository itself you can use a [workroom](workrooms.md) instead of a long-lived branch: your changes lie on `main` in a
folder of their own, so nobody loses them, and others can load them beside theirs. It is on trial.

## Before using a live resource

```sh
raptr lease list
raptr lease wait gateway --timeout 60
raptr lease take gateway --who "claude: pack view" --for 20 --why "build rounds"
raptr lease release gateway --who "claude: pack view"
```

Wait counts seconds; take counts minutes. Check that take succeeded
before starting. Release only your own lease. A lease expires on its
own. `gateway`, `install` and names you choose are local to this home.

A gateway lease protects `gateway stop`, `gateway restart` and
`gateway autostart off`. Updates check both `install` and `gateway`
because an installer can replace the running service. A held resource
returns 75 with the worker, deadline and reason. Wait rather than
interrupt a round. An intentional override takes `--force` (`-Force`
in PowerShell). Refusals and overrides go to
`~/.openrappter/leases/journal.jsonl`. Other tools must honor leases
themselves.

`gateway stop`, `gateway restart` and installer updates also refuse with
exit 75 while a gateway-issued card is open. The message names the card and
its creation time. `--force` (`-Force` in PowerShell) leaves the card and any
pending [join](lan.md#joining) in place.

Two questions do not hold `gateway stop` or `gateway restart`: "Absorb material from
<owner>?" and "Add these repositories to Absorb?". They never expire, their
answer is read back from files on the next pass, and a relayed copy keeps its
ticket on disk, so a restart loses nothing. The same goes for a copy of another
member's question that never expires, shown here for the owner: its ticket and
answer are files. A relayed join still holds. Without this a machine with one of
them open could not be restarted until the owner answered. Every other gateway
card still holds, a join above all. Installer updates still refuse on any open
gateway card.

## Leave your work beside theirs

```sh
raptr bench close <id> --note "Pack view ready for review"
```

With other benches open, read the names brought onto the default
branch since you started. Decide what to fold in yourself. The note
stays in `~/.openrappter/benches/`.

> duplicates collapse is literally a wave becoming a particle when desired to our advantage
>
> Kody, December 21, 2026

Collapse is a view. Holdings count copies per SHA-256 without moving
the originals. Two contents under one name are **2 versions, both
available**. A fold keeps the extra version at `<name>@<short-hash>`.
Select it with `raptr absorb use <name>@<hash>` or compare
versions on demand with [collapse on merit](absorb.md#collapse-on-merit).
