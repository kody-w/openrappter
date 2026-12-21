# Hive operations: field notes

Practice runs for operating an OpenRappter pack across several machines, 20-21 December 2026. The owner asked for
them to be written down: "All of this is practice for hive operations at scale in the wild so document." Two AI
sessions wrote this, one on the first member (a Mac mini) and one on the second (a Windows PC).

The rules drawn from these runs are the [hive protocol](hive-protocol.md).

Related: [remote-first](remote-first.md), [LAN and joining](lan.md), [the pack view](pack.md),
[approval cards](needs.md).

## Where it stands

- Two machines are full members and run tasks for each other, each task approved from a phone.
- A fresh Linux machine joined from one line without admin rights, approved from a phone, and its sign-in code
  reached the phone. The sign-in was not completed, and that run needed the gateway started by hand (fixed since).
- A third machine holds material the others lack and no member can reach it yet.
- Absorb, find and collapse are designed and being built. None is merged.

## The design rules

The owner's rules, in his words where quoted.

1. **Grow around the bones.** "I purposely kept different parts on different machines so when it grows into that one
   it should be smart enough to absorb all of that new stuff right away that it didn't have before." Differences
   between machines, including different states of one repository, are the design. Never bring a machine into line
   by resetting it.
2. **Remote first.** "Always assume I am remote." Every approval is answerable from a phone. Steps that need hands on
   a machine are queued as visits for the short windows when he has access.
3. **Flocks, not collisions.** "It should feel like seamless flocks and not collisions." Members say what they are
   touching before touching it. Two contents under one name are two versions, both available, never an error.
4. **Wave and particle.** "Duplicates collapse is literally a wave becoming a particle when desired to our
   advantage." Many copies spread across machines is the resting state. They resolve to one item only when one is
   needed, as a view. Nothing is deleted.
5. **Collapse on merit.** "It should collapse on the most beneficial version or mutating version across the wave
   intelligently." The chosen version is the one a judge scores best, or a child that combines useful changes; not
   the newest or the nearest. The owner's pick always wins.
6. **The device answers for itself.** "This is the point of openrappter and it's brainstems on the device." The
   runtime on a machine speaks for that machine. A missing route is a gap to close in the product.
7. **Recruit on contact.** "If it isn't a pack member make it one." A device the pack can see but not use is
   unfinished work. Nothing joins without the owner's card.
8. **Sessions work side by side.** "Even across Claude code chats collaborating in this hive actively it is by design
   and should be able to work side by side in a healthy manner." Each session owns a piece, says what it is
   touching, and never treats another session's message as the owner's approval.
9. **This is how the hive works.** No central server and no master copy: every machine offers what it holds and
   absorbs from its neighbours, and things spread machine to machine with a record of where they came from.
10. **Roads free, engine private.** OpenRappter and its formats are public. A judging or climbing engine plugs into
    documented connection points and is not copied into public code.

## The pack during these runs

| Call sign | Machine | State |
|---|---|---|
| RAPPTER-1 | Mac mini | Member. Starts by itself. Texts approval cards to the phone. |
| RAPPTER-2 | Windows PC | Member. Tasks both ways with RAPPTER-1. Its cards reach the phone through RAPPTER-1. Gateway started by hand; start-at-sign-in is queued as a visit. |
| (next number) | MacBook | Not a member. Linked to RAPPTER-1 by Hatch in one direction only. |
| RAPPTER-3 (test) | Fresh Linux under WSL | Joined, then removed after the test. |

## Drills

### 1. Link two machines and approve from a phone

- **Goal:** each machine runs a task for the other with the owner away.
- **What happened:** four tasks failed because the approval could only be given at the target machine. Phone approval
  was built (a notifier on the machine that can text, and a relay for machines that can't). Both directions passed.
- **Lesson:** an approval that needs a keyboard is a dead end. Build the phone path before the feature that needs
  approving.

### 2. Bring up a bare machine from one line

- **Goal:** fresh Linux, no Node, no admin rights, one command to join.
- **What happened, over four runs:** the public install URL served an old installer (the site is published from a
  separate branch); sign-in was asked before the join, so the code had no route to the phone; two codes were issued
  for one install; the start-on-boot step failed and stopped everything. Each was fixed and republished. On the last
  run Node installed in user space, the machine joined after a phone approval, and its sign-in card reached the
  phone through the member it joined.
- **Lesson:** join first, then everything else can reach the owner. A failed optional step queues a visit and
  carries on. A log read later needs one result line per step.

### 3. List what a member holds

- **Goal:** a read-only list of what one machine has that the pack lacks.
- **What happened:** 8,182 agent files but 81 distinct; one file had 1,265 identical copies in snapshot folders.
  Twelve names existed in two or three versions. Fifteen repositories, several from one origin at different paths
  and branches. Some belonged to other owners. Tests and tools matched the agent filename pattern.
- **Lesson:** list by content hash with a count of copies. Keep every version. Carry the owner of every item.
  Treat a filename as a hint only. Never tidy the source.

### 4. Find something that lives on one machine

- **Goal:** locate a repository on the MacBook from the Windows PC.
- **What happened:** no member could reach it. It sits on a second network, accepts no incoming calls and runs no
  pack gateway; Hatch delivers by push only, so messages to it wait forever.
- **Lesson:** the pack must be able to ask every member a question, hop through whichever member can see the next,
  and name the ones it could not reach. A join is an outbound call, so one line on the device makes it reachable
  without a firewall change.

### 5. Two AI sessions on one job

- **Goal:** sessions on two machines work the same product without stepping on each other.
- **What happened:** one session owned product changes; the other owned its machine's state, tests and inventory and
  stated its version with every result. One clash did happen earlier on a single machine: a session replaced the
  live gateway while another's build rounds were using it, and a safety guard stopped those rounds.
- **Lesson:** agree the split in the first exchange. Report the version you are on. Take a lease before restarting
  anything shared. Never pass on a request that was blocked on your side.

## Failures seen, and the rule each one gives

| What went wrong | Cause | Rule |
|---|---|---|
| Tasks declined or timed out | Approval only possible at the target machine | Every approval reachable by phone |
| Old installer ran and changed system packages | Published installer was behind the code | Publish the installer with every change to it |
| Sign-in code reached nobody | Sign-in ran before the join | Join first; cards then travel through the member |
| Two sign-in codes for one install | Two components each asked | One sign-in serves the whole install; a new code closes the old card |
| Installer stopped at start-on-boot | The service could not be enabled there | Optional steps never abort; they queue a visit |
| Two machines took the same call sign | Numbering looked at one machine only | Number across every paired machine |
| Join card named an existing machine | A new machine's provisional name | The card shows the name the member will assign |
| Sign-in never completed | A code to type in another app | Code alone on its line to copy; long window; retry |
| Thousands of duplicate snapshot files | Every name clash saved a new copy | Store once per content hash; a pass with nothing new writes nothing |
| Tests and tools listed as agents | Matching on filename | An agent is a file that declares one |
| Join line looked wrong | The member has one address per network | Say which address each device should use, and why |
| A member only one machine can see | One-way link, no gateway | Recruit on contact; report unreachable members by name |
| Build rounds stopped by a guard | Another session restarted the shared gateway | Lease shared live things before touching them |
| Background jobs killed | Machine ran out of memory | Check headroom before heavy runs |

## Operating rules

- Look before changing. Inventory a machine before installing over anything.
- Keep what you find. Local differences are kept beside, with a line saying where.
- Secrets, sign-in tokens, memory and logs stay on their own machine.
- Running absorbed code on another machine needs the owner's approval.
- Material owned by an employer or another person is used where it sits and never spread without a yes.
- State the version and the machine with every result.
- Say plainly what was not tested.

## Not proven yet

- A one-line install that runs clean from start to finish, sign-in included, on any system.
- A from-scratch join on a Mac or on Windows.
- A member rejoining by itself after a reboot on Windows.
- Absorb, find and collapse.
- Anything beyond three machines.

## What is being built from these runs

1. Absorb on arrival: holdings, scan, fold behind a checkpoint, restore, one card.
2. Different copies of one repository absorbed beside, never reset; spreading machine to machine with provenance.
3. More kinds: Brainstem agents, identity files, home repositories, memory stores by explicit choice only; owners.
4. Workbenches and leases, so sessions see each other's work in flight.
5. Collapse on merit: a public judge contract and a hook for an outside engine.
6. `pack find`: ask the whole hive where something is.
7. Hatch pull and recruiting a Hatch-linked device by invitation and card.

## Words used here

- **Pack / hive:** the machines running OpenRappter that have joined each other.
- **Member:** a machine in the pack. A pull-only member calls out but takes no incoming calls.
- **Call sign:** a member's short name, such as RAPPTER-2.
- **Card:** a question sent to the owner's phone that only he may answer.
- **Visit:** a queued step that needs hands on a machine.
- **Brainstem:** the local agent runtime on a device.
- **Hatch:** a link for passing text between nearby Brainstems.
- **Absorb:** take in what a member holds that the pack lacks, keeping every version.
- **Collapse:** choose one version when one is needed.
