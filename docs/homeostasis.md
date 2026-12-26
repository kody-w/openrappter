# Resting with the pack

```sh
openrappter pack tend --dry-run --json
openrappter pack tend --rhythm sense
openrappter pack tend --rhythm digest --json
openrappter pack waiting
openrappter pack dig --json
openrappter pack harvest
```

The TypeScript gateway checks every minute while idle. With less than `minFreeGB` available (on a Mac cached files count, since macOS
gives them up when asked) it still does the light steps
(pulse, heal, update questions) and leaves out the rest. `tend` runs what is due **here**.
`--rhythm` requests one rhythm, not a waiver of its prerequisites. A dry run can probe
paired machines but does not exchange changes, run commands, notify or modify files.
`/pack` shows **Resting**: the last observed pulse, level and reason per member, today's
UTC change count, drafts newest first and the owner list oldest first (shortest first
on ties). An absent pulse isn't proof of an outage. Card details stay in `needs`.

Set `homeostasis.enabled` to `false` in this machine's `config.json` or set
`OPENRAPPTER_NO_HOMEOSTASIS=1` to disable tending. Defaults:

```json
{
  "homeostasis": {
    "enabled": true, "notice": false,
    "minFreeGB": 4, "minDiskGB": 1, "logBytes": 10485760,
    "abilities": [], "specialties": [], "roots": [],
    "harvest": { "allowPaid": false }
  }
}
```

All paths below are relative to `<home>/homeostasis`. `state.json` holds due times,
last observations and unresolved steps. An unchanged repeat preserves file times.
The pass neither answers nor raises approvals. Concurrent automatic [absorb](absorb.md)
comparisons list missing items without requesting or performing a fold. A proposal
is not consent; run normal owner commands separately.

## The ladder

* **Alive.** Pulse (five minutes) records the gateway, live pairings, sign-in file
  presence only, free memory and disk in GiB, version, abilities and level in
  `vitals.json`. Heal (on symptoms) can start only this home's configured gateway
  under a [lease](side-by-side.md), retry an already computed LAN reply and redeliver
  pending visits. It doesn't rerun the task or repair the peer.
* **Safe.** Low disk triggers Tidy instead of Harvest. Weekly Tidy shelves expired
  unanswered local cards, oversized `.log` files in `logs/` and `gateway.log`,
  week-old flat scratch files and restored checkpoint journals older than 30 days.
  It checks both copies by SHA-256 before removing the original or truncating a log.
  `shelf/<hash>/` stays local. A bad shelf stops higher work. This checks the shelf,
  not the recoverability of all the owner's repositories.
* **Belonging.** Hourly Sense hashes holdings, excluding bench heartbeats, and uses
  [Find](pack.md)'s provenance and visit mentions to report “known, no route”.
  Digest needs live pairing, including recent pull-only check-ins. The daily report
  notes members observed below Belonging for a day and abilities with only one holder.
  Sense also counts, once an hour, the jobs on [this device](device.md) that fail or hang.
* **Competence.** Daily Digest exchanges changes, reports versions for on-demand
  [merit comparison](absorb.md#collapse-on-merit) and calls `DreamAgent` only with
  `action: "audit", dry_run: true`. Only counts enter `digest.json`. No memory,
  agent, code or owner selection is rewritten. A new inventory must be digested
  before contributing again. Set `notice: true` to invoke the existing `needs.notify`
  executable with argument `digest` and `OPENRAPPTER_DIGEST` pointing at the report.
  This is **not** a card ID. Use a notifier that understands this argument. At most
  one attempt per local member per UTC day, only on new ledger lines.
* **Contribution.** Harvest requires spare capacity, current inventory and digest,
  no task and at least a minute without input where presence can be measured.
  It yields to work, low resources and owner activity. The level drops to Alive
  on low memory or activity. A job interrupted by the idle check is retried from
  its existing work directory; the command must support restart.

While idle, a machine whose owner turned the [builder](builder.md) on also fixes what it wrote down about itself, one
pull request at a time.

## Tidying the shared checks

The repository rests too. Whenever CI ends, and hourly when GitHub's timer fires, `.github/workflows/tidy-ci.yml` runs
`scripts/ci_tidy.py`, which cancels CI runs
nobody is waiting for: a pull request that was closed or pushed again, or a run still queued for a commit that `main`
has moved past. A run on `main` that has started is left to finish. It needs no member awake. Nothing is deleted and a
cancelled run can be started again. When GitHub had no machine for a check on a commit that still matters, it is asked
for again, up to five attempts. The TypeScript tests on a Mac run once a night on `main`; when they failed they are asked for once
more, and again when `main` has moved on, so a mend is proven without waiting for the next night. GitHub may leave out a run that is due at a set
time: when the Macs' tests or the day of trouble had no turn on `main` for 26 hours, they are started.
A fix of the builder's that is ready and green everywhere else gets a turn on a Mac, once for each commit, as the session that merges those asks for it and may start none. If GitHub leaves any question unanswered, that pass cancels nothing.
`python3 scripts/ci_tidy.py --dry-run` shows what it would do.

## A day of trouble

Every night `.github/workflows/trouble.yml` runs `tests/trouble/day.mjs` on a machine that is thrown away. A member is used as a person
uses it, with a stand-in for the model, and then broken on purpose: killed in the middle of an answer, without its model, with
a full disk, and with an update cut off at three moments. After each it must answer by itself within two minutes and still know what it was told
and what it learned. It runs on Linux and on Windows; no disk is filled on Windows. What it does not survive yet is in `tests/trouble/pending.txt`. A fault found this way gets a mend, and its line leaves the list.

## Changes, not replacement

The Dream Catcher rule: parallel streams produce deltas; only the view supersedes.
The normal paired HTTPS `peer.holdings` full inventory remains the first-contact
protocol. `{since:N}` requests up to 256 changes after N distinct records by that
pinned author. The reply is `{since,deltas,more,received}`; `received` is the reverse
cursor. The caller can include `stream:{since,deltas,more}` and its `pulse` on this
same route. One outbound connection suffices. This is direct evidence, not a right
to author another member's stream. Retry from the last durable count.

`ledger.jsonl` is append-only, in physical arrival order. The canonical ledger sorts
by **(UTC day number since epoch, UTC ISO timestamp with milliseconds, member ID,
kind:name)**, then canonical row bytes. Each row has `digest,time,member,kind,name,
sha256,copies,change` (`new`, `changed`, `gone`); `changed` can name the hash it
`replaces`. Gone means zero copies of that version. Exact replays add nothing.
Different rows under one key are both kept and flagged in `contradictions`, never
settled by arrival order. Distinct live hashes stay side by side; the judge can use
their copy counts, not fetch bytes or authorize a choice from the ledger alone.

## Pack healers
An installed Synapse pack may name a healer in its index (`synapse/packs/<id>.json`):
`"tend": {"command": ["/abs/exe", "args"], "reads": ["/abs/dir"], "writes": ["/abs/dir"]}`.
Heal runs every pack healer hourly, and again on any pass while one of its issues is
open. Like the commands below it is an executable and arguments, **not a shell**: one
JSON object in (`{home, pack, rooms}`), one out (`{"issues": [], "did": []}`), two
minutes, no network. In the OS sandbox it may write only that pack's own rooms
(`synapse/homes/<guid>` of its index) and the folders in `writes`, and read only
those, `reads` and the system. Each issue waits in Heal, named by its pack. A
malformed index, or a command that is not an absolute path, is never run.

## Two optional commands

Like `absorb.collapser`, each setting names an executable and arguments, **not a
shell**. Use a self-contained command such as `node /absolute/path/tool.cjs`.
One JSON object on stdin, one JSON object on stdout, exit zero, five seconds,
64 KiB output. No network, inherited credentials or unsandboxed fallback. An
invalid reply is an error. No string returned is executed.

* `homeostasis.merger` receives `{deltas,view,contradictions}`: new rows since
  this member's last digest, current per-member versions and conflicting rows.
  Return `{"proposals":[]}` or up to 512 entries with exactly `action`, `kind`,
  `name`, `sha256`, `member`, plus `target` **only** for `assimilate`. Both IDs
  must be observed members; source and hash must match the view. `weld` requires
  multiple versions. `retire` does not delete. No specialties, memory, benches,
  organs or loose files. Without this command only “listed there, missing here”
  is suggested. The command works in disposable scratch.
* `homeostasis.coldStore` receives the local `dig.json` report
  `{member,projects:[{path,status}],files:[{path,sha256,known}]}`. It can read
  reported files and write in `cold-store/`. Return `{"stored":["<sha256>"]}`
  using only hashes in the report. `cold-store.json` records that claim, **not**
  independent verification or permission to delete originals.

## Local drafts and archaeology

Declare special tools, hardware or reach with `specialties` (also abilities).
OS, architecture and detected tools supplement `abilities`. For example,
`--task "Check the scene" --on best:blender,gpu` prefers a paired specialist
matching both requirements. Ordinary remote task consent still applies.
Use only public capability labels. A unique capability is a reason to route,
not to copy. A job better suited elsewhere is listed for routing, never sent
to execute remotely by a pass.

Place one JSON file per job in `backlog/`, in filename order. No jobs ship there.
Examples: [test sweep](homeostasis/test.json), [batch conversion](homeostasis/ffmpeg.json),
[render](homeostasis/render.json). Replace sample paths with owner-controlled inputs.
`name` is a unique stable ID. `minutes` is the estimate and runtime limit. `input`
is an optional read-only immediate child of an absolute configured project root.
Open workbenches are excluded. `source` defaults to `owner`; `accepted` is only
for accepted, free, local, reversible proposals with no external input grant.
`class` must be `local` for ordinary work. `paid`, `paid:true`, `modelSignIn:true`
and model sign-in needs require an owner job and `harvest.allowPaid:true`; this
never grants network or credentials. `publish`, `delete`, `other-owner` and
`card` are owner steps, never executable here.

One eligible command runs at low priority under the [judge sandbox](absorb.md#judge-contract-v1)
in `harvest/<name>/work/`; `result.json` beside that directory records finish time,
exit code and stdout. No push, install, publish or merge step. A finished job gets
one line in the digest. macOS needs Seatbelt and Linux needs working bubblewrap
namespaces. Windows and hosts without isolation do not run external jobs.

With `roots` configured, `pack dig` is also a daily built-in harvest pass. For
each non-hidden child project it distinguishes safe, unpushed, dirty (ignoring
CRLF-only changes), no remote and not a repo. Safe means clean and reachable
from **local remote-tracking refs**, not a fresh network check. Open benches
are skipped. Loose source, writing and media files are hashed locally, excluding
hidden, linked and generated material. Only `loose` hashes and counts enter the
stream; `digest.json` groups them by hash across members. No repository creation,
movement, upload or push. Configure only roots you own.
