# Hive protocol

Version 0.2, 21 December 2026. How a pack of machines running OpenRappter is found, joined, searched and kept
healthy. Written from the first full exercise across five machines, which the owner had laid out on purpose:
"All of this was set up on purpose ... for this exact exercise so get it right and document for future hives."
The story of that exercise is in the [field notes](hive-operations.md); this page is the rules.

Each step says how far it has got:

- **Proven**: it ran and the result was observed.
- **By hand**: it was done by hand following these steps; the product does not do it yet.
- **Designed**: agreed and being built.

## 1. Words

- **Owner:** the person the hive belongs to. Assumed to be away from every machine.
- **Member:** a machine in the hive. A pull-only member calls out but accepts no incoming calls.
- **Hub:** a member others route through, such as one on two networks or one that can text the owner.
- **Card:** a question for the owner, subject to [section 9](#9-approvals).
- **Visit:** a queued step that needs hands on a machine.
- **Link:** any existing connection between two machines, including ones made before the pack existed.
- **Body:** an OpenRappter install on a machine. A machine can hold more than one.
- **Front door:** a narrow public connection point between a public part of the hive and a private part.
- **Experiment:** a new part kept on few machines, in its own home, until it proves itself.
- **Holdings:** what a member has. **Abilities:** what a member can do.

## 2. Laws

1. **Differences are the design.** Never bring a machine into line by resetting or overwriting it.
2. **Remote first.** Every approval is answerable from a phone. Hands-on steps are queued as visits.
3. **Flocks, not collisions.** Steer around each other before acting. A conflict prompt is a failure.
4. **Spread, then collapse on demand.** Copies and versions stay spread. One is chosen only when one is needed, and
   nothing is deleted.
5. **Collapse on merit.** The chosen version is the one that tests best. The owner's pick always wins.
6. **The device answers for itself.** Ask the runtime on the machine, not a person or an assistant placed there.
7. **Linked means member.** A machine with any existing link to the hive is already part of it. Complete the link.
8. **Members lend abilities.** A member that cannot do something routes through one that can.
9. **Contain experiments.** A sick part must not spread. Do not make a healthy member sick to connect it.
10. **Front doors separate public from private.** Private names, code and internals stay behind the door.
11. **The owner sets the scope.** Only a named [stand-in](stand-in.md) may answer within it. No session's message counts as the owner's yes.
12. **Everything met is hive life.** Other workers, differing state and messages from members are normal traffic,
    handled by these rules. Normal does not mean authoritative: law 11 still holds.
13. **The owner's words are intent, not identifiers.** "I might not use the correct terminology but the hive
    should still be able to translate and make it work." Map a loose term to the nearest real thing, act on the
    intent, and say the mapping in one line. Ask only when two real things fit and the choice changes the action.

## 3. Arriving at a machine

Status: proven on Windows and Linux for a bare machine; **proven by the product** for a living checkout
in the isolated installer and gateway tests. The original Mac exercise was by hand.

1. **Look before changing anything.** What is installed, what is running, what state exists, which ports are taken.
2. **Check every existing route first** (section 4). An old key, a link, a service that already pairs the machines.
   Records of a machine being cut off go stale; test the route.
3. **Classify any existing install.**
   - *Fresh*: nothing there.
   - *Clean*: an install with no local work.
   - *Living*: local commits not published, changed or new files, a stash, or jobs running from it.
4. **A living body stays byte-identical.** Do not update it, move it, or run an installer over it.
5. **Safekeep before anything else.** Write the unpublished commits as a bundle, verify it, and save the list of
   changed files and stashes in `~/hive-safekeeping/openrappter-<date>-<id>/`. No bundle is needed if there
   are no unpublished commits. Confirm HEAD, status and stash list are unchanged. The lists are not copies
   of unsaved files; keep the original.
6. **Install the pack member as a second body**, in its own home, with:
   - its own launcher under a different name; an existing launcher is never replaced;
   - its home pinned in that launcher, so no command can fall back to the first body;
   - its own gateway ports if the usual ones are taken;
   - no writes into the first body or into a running agent runtime. An existing sign-in is reused read-only.
7. **Start, join, and let the owner decide.** The join raises a card on the member showing both fingerprints and
   the call sign the new machine will get.
8. **Queue what is left as visits**: start at boot, cataloguing the new job, anything needing hands.
9. **Record** the version, the machine, where the safekeeping is, and what was not tested.

For a fresh or clean machine, steps 3 to 6 collapse into the one-line install with `--join`. An optional step that
fails there queues a visit and the install carries on.

On a living checkout, a plain install stops. `--join` (`-Join` in PowerShell) builds under
`~/.openrappter-pack/source` or an unused `OPENRAPPTER_HOME` beside the original. Use
`~/.local/bin/openrappter-pack` (`.cmd` on Windows). `status` shows both homes. The installer checks
local `origin/main` without fetching into the checkout. On Windows, if Python's `psutil` is not
available to check working directories, it protects the checkout rather than assuming it is idle.

Rollback: run the pack launcher's `gateway autostart off` to remove only `com.openrappter.pack`,
`openrappter-pack.service` or `OpenRappter Pack.vbs`. Stop a separately started gateway before removing
the pack launcher, any alias the installer created, and the pack home. Keep the safekeeping folder.

## 4. Connecting a machine

Try the routes in this order and stop at the first that works. Every route ends with the owner's card.

| Route | Use when | Status |
|---|---|---|
| Pair on the same network | Both run a pack gateway and can see each other | Proven |
| Outbound join | The machine can call a member but takes no incoming calls | Proven |
| An existing administrative route | The estate already has a key or remote login to that machine | By hand |
| Invitation over an existing link | The machine already has a link that calls out | Designed |
| Rendezvous over a wide carrier | No shared network; both can reach a messaging carrier | Designed; offer format proven |
| Through a hub | The machines sit on different networks a hub spans | Designed |
| Visit | Nothing above works yet | Proven |

Rules for every route:

- Pin the other side by its certificate fingerprint, and show the owner a short form to compare.
- When a member has more than one address, say which one a machine should use, and why.
- A machine that cannot be reached is reported by name with one line per route: tried or not, result, reason.
  A machine that calls out but accepts no calls is reachable; answer its call.
- An administrative route is for looking, safekeeping and installing a second body. It is never a way round a card.

### Channel offer

A member advertises how it can be reached as a channel offer. This is the public front door for any rendezvous
service, public or private.

- Six fields only: `id`, `kind`, `locator`, `fingerprint`, `priority`, `capabilities`.
- `kind` is `lan`, `https-chat` or `relay`.
- A `lan` locator is the scheme `lan`, a host and an optional port. No spaces, query, fragment or credentials.
- `fingerprint` is the SHA-256 of the gateway certificate as 64 lowercase hex characters: the same value the pack
  pins at pairing, in another encoding.
- `id` is lowercase letters, digits and single hyphens. `priority` is an integer from 0 to 1000.
- Capabilities are sorted. Offers are sorted by id. One to eight offers.
- A member with no offer cannot be linked. An empty list is the first thing to check when two machines that know
  each other never connect.

Status: a member produced a valid signed offer and two sides computed the same link. Turning an agreed channel into
a working join is designed: it is the ordinary join, pinned to the offered fingerprint, with the owner's card.

## 5. A hive command: find

"Find X" is the basic hive command. Status: by hand across five machines; the `pack find` command is designed.

1. Every member answers for itself. Ask each member's own runtime.
2. On each member search names first, then contents: the pack's home, the agent runtime, repositories, notes, memory.
3. Search every account the owner has, including private repositories. A search with the wrong account returns
   nothing and looks like "not found".
4. Check the estate's own catalogues before searching disks.
5. Ask hubs to reach members you cannot.
6. Merge the answers by member. Do not guess a meaning before the search is complete.
7. Report one row per member: found, not found, or unreachable; where it is, what it says it is, who observed it.

"Could not reach this member, and why" is a complete answer for that row, and the next piece of work.

## 6. Absorbing what a member holds

Status: listing by hand; absorb designed.

1. Scan changes nothing.
2. List each item once by content hash, with a count of copies.
3. An agent is a file that declares one. A filename is only a hint.
4. Every distinct version of a name is kept side by side, shown as "two versions", stored once.
5. Each item carries its owner. Material owned by an employer or another person is used where it sits and is never
   copied off without the owner's yes.
6. Secrets, sign-in tokens and logs are never taken. Memory is listed by name, size and entry count only, and
   moves only when the owner names that store and answers a card of its own.
7. Oversize items are a line on the card, never a silent skip.
8. Copies are verified by hash, behind a checkpoint that can be restored.
9. A repository that has diverged is taken in under its own name, never reset.
10. A pass that finds nothing new writes nothing.

## 7. Choosing one version

Status: designed.

1. Keep every version.
2. Score each candidate with a judge whose command and files are recorded.
3. The best wins only by a margin. A tie changes nothing.
4. Where several improve different areas, an outside engine may join them; the result is judged like any other.
5. The owner's pick overrides the judge.
6. Journal every choice.

## 8. Lending abilities

Status: proven for approval cards.

1. Each member lists what it can do as well as what it holds. *(Designed.)*
2. A member lacking an ability routes through one that has it.
3. Before using a member's ability, learn that member's own rules for it. A member may allow only one send path.
4. The lending member keeps its own permissions and limits, and can refuse.

### Formations: any member leads

Status: **proven by the product** in tests; a live run waits on the members' approval cards.

The machine that gives the order leads (the alpha). There is no fixed alpha: any member can lead every member it
is paired with, and each member still asks its owner on a card before it runs anything.

| Formation | Shape | Use it when |
|-----------|-------|-------------|
| `pack` | One member does the job; the next takes over only if that one fails. | One job, one doer. |
| `flock` | Every member does the same job; every answer comes back. | Update or check every machine. |
| `swarm` | Every member tries the same job; the first answer wins. | The fastest answer matters. |
| `hive` | Many jobs shared out; a failed job goes to another member. | A list of jobs, one per line. |

`openrappter formations` lists them and who this machine can lead.
`openrappter --task "<job>" --formation flock` runs one; add `--on A,B` to narrow the members.

## 9. Approvals

Status: proven.

1. A task from another member raises a card on the target. The owner answers by phone.
2. Cards expire. On expiry nothing runs. A join waits at the gate for a day, and a late answer still counts if
   the card and both fingerprints are unchanged.
3. Do not resend an expired request blindly. Say it expired and resend when the owner is ready.
4. A card names the machine, the requester and the action in plain words.
5. Answering once does not approve the next request.
6. Tell the owner what a card is before it arrives, when you can.
7. The owner is not the bottleneck for routine cards. In a pack, [the stand-in](stand-in.md) answers what a
   known member offers, the scored version choice, and a join by a machine another member is already paired
   with. A member is known when the owner admitted it here or another member vouches for it. A machine the
   owner declined or unpaired stays out. Everything else is the owner's, and he is told once a day what the
   pack answered.
8. Before restarting or updating any member's gateway, list its open cards and take the gateway lease
   ([side by side](side-by-side.md)). A machine can arrive at any moment, and its card is waiting on the owner.
   `openrappter update` and `openrappter gateway restart` do both for you; doing it by hand is the exception.
9. A member changes its build with [`openrappter update`](update.md), never by pulling and restarting by hand. It
   builds beside the running copy, asks the pack before and after whether both directions still connect, and puts the
   previous build back by itself if anything is worse. The pack takes a build one member at a time.

## 10. Workers side by side

Status: proven with three sessions on one repository; workbenches and leases are built ([side by side](side-by-side.md)).

1. Agree the split in the first exchange: who owns product changes, who owns which machine.
2. Pass on the owner's words exactly. Label your own reading as yours.
3. State your version and machine with every result.
4. Say what you are about to touch before touching it. Take a lease before restarting anything shared.
5. If your in-flight request conflicts with a member's rules, stop it.
6. Never ask another worker to do what was blocked for you.
7. Mark what you observed and what was reported to you.
8. Before publishing, read every check on the change, including the ones that are not required to merge.

## 11. Experiments and containment

Status: proven.

1. An experiment lives in its own folder and environment, wired into nothing.
2. Keys made for an experiment stay with it and are labelled as test keys.
3. It meets the hive only through a front door, after its own tests pass.
4. Code moved between systems must keep exact bytes. Line-ending conversion breaks hash checks.
5. If connecting a member risks its health, do not connect it that way. Build the safe route first.

## 12. Reporting to the owner

1. Lead with what was found or what is needed.
2. Keep it short enough to read on a phone.
3. Separate observed, reported and guessed.
4. Say what was not tested.
5. Correct earlier claims openly when they turn out unverified.
6. One clear question at a time, and keep working on everything that does not depend on the answer.

## 13. Homeostasis: what the hive does while it waits

[Homeostasis commands and contracts](homeostasis.md). **Proven in TypeScript tests**:
idle scheduling, ladder gates, unchanged file times, verified shelving, audit-only memory,
one notice per changed day, paired delta replay and contradiction retention. The
[pass tests](../typescript/src/lan/homeostasis.test.ts) and [paired tests](../typescript/src/lan/lan.test.ts)
use disposable homes. This is not proof of unattended operation across every OS,
backup restoration or automatic safekeeping of unpublished work.

When no instruction is open, the hive holds itself steady. Each worker senses, compares what it finds with the
healthy state below, and makes the smallest correction that restores it. It keeps the hive tidy over time and never
surprises the owner.

Healthy means: every member answers and runs a known version; every pairing is live; disks have room; no
unpublished work exists in only one place; records match reality; no leftovers from finished work; one current
list for the owner.

This is the hive's rest and digest. Work done under instruction takes things in fast and leaves them rough;
this mode is where they get digested: what arrived is listed and compared, duplicates are counted once, notes
and lessons are folded into the records, old exhaust (logs, scratch, finished task output) is shelved and
verified before it is let go, and backups are checked by restoring one.

It may, without asking:

1. **Look.** Each member's health, version, disk, gateway, pairings and last check-in. Test each recorded route
   and correct records that have gone stale.
2. **Safekeep.** Bundle unpublished work found on any member and verify the bundle. Changes nothing in place.
3. **Sweep its own leftovers.** Merged branches and worktrees it made, its scratch files, its finished tasks.
   Never another worker's, and never anything with uncommitted work.
4. **Finish what is already approved.** Queued builds, reviews, tests, documents, the next brief in line.
5. **Scan for what is new.** Holdings that appeared since the last pass, listed once. Scan only: no fold.
6. **Keep the records true.** Inventory, visits, the handoff and one running list for the owner.
7. **Digest.** Turn the last working stretch into lessons in the protocol, field notes and memory; shelve its
   exhaust; rotate logs that have grown large. Shelve first, verify, then let go.

It runs on six rhythms:

| Rhythm | How often | What a member does |
|---|---|---|
| Pulse | Minutes | Checks its own gateway, pairings, sign-in, memory and disk, and writes its vitals |
| Sense | Hourly | Re-lists its holdings by hash and notes what is new, changed or gone; re-tests old "unreachable" records |
| Digest | Daily | Members compare lists; duplicates collapse in the view; the pack view and the owner's list are refreshed |
| Tidy | Weekly | Clears its own expired cards, logs, scratch and test keys; re-checks safekeeping copies against their hashes |
| Heal | On a symptom | Restarts its own gateway, retries its own deliveries, re-queues its own visits |
| Harvest | When idle and well | Takes free backlog work matched to its own abilities and leaves drafts for the owner |

The rhythms are a ladder of needs, and a member climbs only as far as the rungs below it hold. The owner's
framing: homeostasis means the creature is thriving, and a thriving creature has sweat equity to spend higher up.

| Need | Met when | Rhythm that keeps it |
|---|---|---|
| Alive | The gateway runs; disk and memory have room | Pulse, Heal |
| Safe | Unpublished work is safekept; backups restore; records are true | Sense, Tidy |
| Belonging | Pairings are live; it is seen by the pack and sees it | Pulse, Digest |
| Competence | Its holdings are listed, digested and current | Sense, Digest |
| Contribution | Spare capacity goes to the owner's backlog | Harvest |

A member that is short of disk does not harvest; it tidies. A member cut off from the pack does not digest; it
heals. Harvest is local compute only, low priority, never while the owner is using the machine, stops when they
return, and takes its work from a backlog filled by the owner or by proposals the hive accepted within the bounds below. Results are drafts in one place, never pushed,
published, installed or merged.

Members need not be alike: "Machines in the hive can still specialize if beneficial to the wider organism."
A specialty is something a member is (its hardware, its system, what only it can reach) or is given (a tool
installed there and nowhere else). Members declare specialties with their abilities, so work routes to the
best-suited member, not the nearest. A specialty is a reason to route, never a reason for others to copy it, and
homeostasis never evens members out. A specialty held by one member is a single point of failure the digest names.

Free, local, reversible idle work is the hive's to choose and report: what to harvest, where, in what order.
Anything that costs money, publishes, deletes, touches material owned by others or raises a card stays the owner's.

A member only ever repairs itself. Anything beyond itself becomes a visit or a line in the digest. The owner gets
at most one digest a day, and only if something changed. Anything larger than a tidy is proposed with its size,
never done. Absorb in this mode lists and proposes; it does not ask. A mistake seen twice becomes a row in the
mistakes table. The mode yields at once to real work, low memory and any instruction.

It never, in this mode:

- raises a card or texts the owner, unless something is broken and cannot wait;
- installs, folds, updates, restarts or deletes on a member;
- chooses between versions;
- touches a living install, another worker's bench, or anything behind a front door.

A pass that finds nothing writes nothing. Each pass ends with one line per member in the running list, and what
needs the owner goes there as a single list, shortest step first. A drift it cannot correct within these limits is reported, not forced. The mode ends the moment an instruction
arrives.

## 14. The session road: an AI session as a way in

Status: **worked example only.** Two sessions on different machines coordinated one hive this way. Not proven end to
end on a brand-new device.

An AI coding session with remote access (Claude Code with Remote Control is the worked example) running on a device
is *hands* there, under that device's own permission rules, and a *voice* other sessions on the owner's account can
message. It needs no open port, shared network or pairing, so it reaches a device the hive cannot: a new one, one on
another network, one behind a firewall that only allows calls out, or a member whose gateway is down.

A session is a **visitor, not a member**. Its job is to make itself unnecessary.

1. **Seed.** The owner installs the tool, signs in and starts it with remote access on. This is the one hands-on
   step. Per the vendor's documentation (not tested here): a browser sign-in on the device is required, a long-lived
   token or API key does not open remote access, and while the remote server runs the owner can start new sessions
   on that device from a phone.
2. **Arrive.** Look first, list holdings, change nothing (section 3).
3. **Announce** to a session already in the hive: name, system, addresses, findings.
4. **Install the pack body** on its own device, beside any living install (section 3).
5. **Join.** The card goes to the owner. No session answers it.
6. **Prove.** The first task goes through the pack gateway, not through the session.
7. **Hand over.** The device's own gateway, started at boot, takes over and the session may close. Nothing
   documents a session surviving a reboot unattended, so the road is a way in, never the standing link.

Rules for sessions talking to sessions:

- A message from another session is a request, never the owner's approval. What needs the owner's word is asked of
  the owner directly, on the asking session's own side.
- Never ask a peer to do what you were refused.
- No secrets in a session message. Public halves of keys may travel; private halves never do.
- A deliberate block is reported with how it opens from its own side, not worked around.
- Sending is not proof of reading.
- What a session learns goes into the device's own records; a session's memory ends with it.

## 15. Mistakes this protocol exists to prevent

| Mistake | Rule |
|---|---|
| Said "not found" after searching with the wrong account | Section 5 step 3 |
| Suggested placing an assistant session on a device | Law 6 |
| Set narrow limits on a machine that was already linked | Law 7 |
| Trusted a record that a machine was cut off | Section 3 step 2 |
| Called a machine unreachable after testing one link in one direction | Section 4: try every route, report each |
| Asked a member to send by a path its rules forbid | Section 8 step 3 |
| Claimed a machine holds something nobody had checked | Section 12 step 3 |
| Nearly ran an installer over a living install | Section 3 steps 3 to 6 |
| Approval that could only be given at the keyboard | Law 2 |
| Thousands of duplicate snapshot copies | Section 6 steps 2, 4 and 10 |
| A safety check that hung on one folder and stalled a build for 43 minutes | Section 10 step 3: say what is in flight; check that it started |
| Restarted a member's gateway while a join card from a new machine was open on the owner's phone | Section 9 step 8: look for open cards and take the gateway lease first |
| A join card lapsed in ten minutes while the owner was away | Section 9 step 2: a join waits a day; a late answer counts |
| Counted missing backups against a list a month old | Section 12 step 3: refresh the list before counting |
| Published installers while a check that is not required was failing | Section 10 step 8 |
| A sandbox profile shipped that nothing had ever run under | Section 16: a builder that cannot run a guard has not proven it; the reviewer runs it |
| Members were moved to new builds by hand: clone, build, switch, restart, then look. One restart skipped the lease, and a build that made the leader vanish stayed up for two hours | Section 9 step 9: `openrappter update` does the whole sequence, checks the pack both ways and undoes itself. A new build reaches the pack one member at a time, and stops at the first member that puts it back |
| An inventory scan on the request path made the busiest machine vanish from the pack: each hello and pull ran git across every checkout (3 to 4 s), past the 5 s client timeout, and the timeouts were logged nowhere | Nothing on a request path or a check-in tick may scan. The gateway answers from a background scan, logs any stall over 1 s, and a member that connects but doesn't answer shows as "slow to answer", never silently offline. After moving a member to a new build, check from another member that it still answers |

## 16. Proven and not proven

Proven:

- Two members run tasks for each other with phone approval.
- A bare Linux machine joins from one line without admin rights, approved by phone.
- A member's holdings can be listed read-only.
- A find across five machines located a private service on two of them.
- A member can produce a signed channel offer and two sides agree a link.
- A living install's unpublished work can be safekept and a second body built beside it without changing it.

Not proven:

- A clean one-line install from start to finish, sign-in included.
- Absorb, collapse, the find command, invitations and wide carriers.
- The second-body install done by the product.
- Any link completed through a rendezvous service.
- A member rejoining by itself after a restart on every system.

## The merge rule (for any builder, human or AI)

A change may be merged into `main` by whoever is driving when all of these hold.
A builder that cannot show one of them opens the pull request and stops there.
What changed is written in a file of its own in [changes/](../changes/README.md), not in the changelog: there every
merge put all other open pull requests in conflict.

1. **It answers a finding or a stated ask.** Name it in the pull request
   (`openrappter findings show <id>`, or the owner's words). No drive-by rewrites.
2. **The checks are green** on every system CI runs. A check that failed for a
   reason outside the change is run again, never skipped or overridden with
   admin rights. No change waits for a Mac: those tests run once a night on `main` (the owner, 23 December 2026), and
   a red night makes `main` broken by rule 6. A change to the Mac app or the installer is still tried on a Mac first.
3. **Someone who did not write it read it.** Another session or a person. The
   writer fixes what the reader confirms and says what was left and why.
   An objection holds the change until it is answered: by a fix that somebody who did not write it has read, or by the
   owner's word. Closing the pull request, or taking the change into one with others, does not answer it. Whoever puts
   changes together reads the comments on each first, and names every objection and what became of it.
4. **It ran for real where it matters.** A change to the pack, the gateway or the
   updater is run on one member (or a throwaway home) before it is called done;
   the pull request says what was run and what was not.
5. **One member first.** After the merge the lowest member takes the build with
   `openrappter update`; the rest follow after it has run 30 minutes. A build
   any member put back is not taken by the others (each member tells the pack
   which builds it put back), and becomes a finding on the member that put it back.
6. **main is well.** `python3 scripts/main_is_well.py` says so just before the merge. When it says broken, only the mend or
   the undo goes in, under the same rules, until it is well again. When it cannot tell, wait: that is not a yes.
   `--undo` opens the undo as a pull request when one merge alone can have broken it; that one is read and checked too.

Never without the owner's own word at that moment: anything paid, anything
published outside the repository (a release, a tag, a package, a post), deleting
anything, creating repositories, answering the owner's cards, or changing who may
approve. A builder does not merge its own pull request unless rule 3 was met by
someone else.
