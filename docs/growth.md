# Growth: how software that builds itself is grown

A pattern for any project that AI builds without a person at the keyboard. OpenRappter is grown this way. The person
uses the thing and says what it is for. The AI does the building.

The picture is synthetic biology: you do not assemble the organism, you set the conditions, add a catalyst and select.
The picture only helps to remember the parts. What counts is the right-hand column. Two of its words mean something stricter
in [the owner's canon](canon.md): there "bones" are an organism's public skeleton, and "the membrane" divides public from private.

| In a living thing | In the project | In OpenRappter |
|---|---|---|
| **Genome** | One main line for what all copies share. Every copy is built from it, and then grows its own ([below](#bones-and-what-grows-on-them)). | `main` |
| **Cells** | Running copies on real machines. Each can feel, and each can be replaced. | the members of the pack |
| **Senses** | A copy writes down what goes wrong with it, by itself, in words others can use. | [findings](findings.md) |
| **Catalyst** | A builder that turns one finding into one change. It starts reactions and is not used up. What survives is decided by proof, not by who wrote it. | [the builder](builder.md) |
| **Immune system** | Tests, a second AI that only looks for reasons against, and a search for private text. | [the merge rule](hive-protocol.md#the-merge-rule-for-any-builder-human-or-ai) |
| **Selection** | A change survives because it was seen to work, not because it reads well. | checks on three systems, then a live run |
| **Division** | A good build spreads copy by copy. Each looks at itself and its neighbours before the next takes it. | [updating](update.md) |
| **Cell death** | A copy that got worse goes back to the build before, without being asked. | rollback |
| **Taking in genes** | The best of older versions and other projects is brought in piece by piece, each with its proof. | `absorb`, and a written inventory |
| **Homeostasis** | Limits on speed, cost and number of open changes. Growth without them is a tumour. | [resting steps](homeostasis.md), `perDay`, `maxOpen` |
| **Membrane** | What the person decides. Nothing inside may open it further; the person can, for stated kinds of question, until they close it again. | [approval cards](needs.md), and [stand-ins](stand-in.md) the owner turned on |

## What it must still do

The owner's stories judge every change. They are in the canon (RAPP's `HERO_USECASE.md`) and in the grail frame.

- **Charizard in the woods.** Two friends, no internet, a device each. The agent passes from one to the other and runs there.
  So: **sneakernet first.** Design for a file handed over with no network, then add the network.
- **The Dream Catcher.** Lives that parted can still come together.
- **Mom's Mixtape.** Someone who is not technical can do it alone.
- **The Pizza Place.** Leave room for a life tied to a place.

**How we know it is there: seven days without a hand** (the owner's yes, 23 December 2026). Someone who is not technical installs it on a
blank computer and uses it for seven days, and nobody has to touch it. That is Mom's Mixtape as a measure. Of two pieces of work, take
the one that brings those seven days closer.

If the owner uses a name you don't know, look in the frame, then the canon. If the frame didn't hold it, say so, and change
what makes the frame, with a check, so that the next one does.

## One card to start from

The newest `body.grail` in `docs/lineages/genus` is the grail: one frame with all it takes to go on. `cards/build.py` encloses it in one RAR card
with the whole organism beside it (`cards/body.py`, which makes the same bytes on any day: every version in it is pinned). `rebuild` brings that to life on a blank device with no network, and
`hand` passes the card to a device nearby. The card itself is about 12 MB and is not kept in git.

## What self-building means

> It's all just RAPP frames being dream caught back as individual instances of these same genus living out their lives all by
> design to keep it as simple as possible.
>
> The owner, 22 December 2026

1. **Live.** An instance grows from the genus in its own way, for its own person, machine and need.
2. **Frame.** What it became is written as a static RAPP frame on its own stream.
3. **Read together.** The frames of several instances are loaded side by side.
4. **Catch.** What several grew by themselves shows a real need. The best of each goes back into the genus, as a frame bound
   to the ones it came from. Where they disagree, both answers are kept.
5. **Prove.** A caught trait enters `main` as an ordinary change, under the merge rule. One that decides who may approve,
   or lets AI act on more by itself, is not ordinary: it waits for the owner by name, as everywhere else.
6. **Go on.** Every instance keeps living and may take the new trait. None is merged over, and none is "the drifted one".

**Nothing goes away, so trying is cheap.** Any frame can be resumed. A dead end costs one instance some time, never the genus.
That holds while frames are only added, and while the bytes they name can still be reached. It does not open
[the membrane](#the-membrane): a message sent, money spent or a private thing made public does not come back with a frame.

The full meaning is [a frame on the genus's stream](lineages/genus/1.json). The first catch, from two lineages, is
[the frame before it](lineages/genus/0.json), told in [One mechanism](one-mechanism.md#two-lineages-one-genus). The
[cycle below](#one-cycle) is how one change is made inside step 5. Frames are written and caught by a session today; no copy does
it by itself yet.

## The question behind every decision

The owner's goal, and the test they set for every choice made here (22 December 2026): "does this get us to our final
goal of this being an adaptive digital organism that builds itself based on the bones I laid out over the past 2 years?"

Whoever builds, reviews or merges asks it before starting or merging anything:

- **Builds itself.** Does the next cycle need the person less, or go better, because of this? Mend a broken step of the
  cycle before adding something new beside it.
- **Adaptive.** Does it let a copy notice, learn or change by itself, where a person had to before?
- **On the bones.** Does it extend what the owner laid down? One file is one agent, and the code is the contract. Context
  is gathered before acting. It runs on the owner's own machines first. Every copy is its own self: one on each
  machine, with its own identity and its own experiences. That is not drift, and no copy is the right one the others stray
  from. What one has learnt the others can take in ([absorb](absorb.md)) and stay themselves. Look in
  [what the owner has already laid down](canon.md) before designing anything.

Three times no: leave it, and say so. The question picks what to work on. It does not replace a check, a second reader or
the owner's word, and "it serves the goal" is never a reason to open [the membrane](#the-membrane).

## Bones, and what grows on them

"There's an overall structure of bones, and then each OpenRappter continues to grow and build around that until the end
of time, independently on their specific devices for how they need to live." (The owner, 22 December 2026.)

| | The bones | What a copy grows |
|---|---|---|
| **What** | what every copy needs to live: gateway, pack, updater, approvals, the way an agent is written | its own agents, memory, settings and identity |
| **Where** | `main`, the same for all | that copy's home folder, on that machine only |
| **Grown by** | [the builder](builder.md), from faults | the copy itself, from what its person and machine need |
| **Decided by** | the merge rule | its person, with a card before new code runs |

Before building, ask which of the two it is. If one copy needs it, it grows there and stays out of `main`. If another copy
wants it, that copy takes it in by its own choice ([absorb](absorb.md)). It becomes bone only when copies cannot live
without it. An update changes the bones and leaves what a copy has grown alone.

**Becoming one again.** Copies live apart, and can still come together when there is a reason to. What makes that possible is
the ground they share: the Grail brainstem and one written form for an agent. Each Grail release is pinned byte for byte.
OpenRappter installs one beside itself and never edits it, so what grew on one copy fits on another. By
[RAPP/1](canon.md#laws-that-are-easy-to-break), histories are united in Dream-Catcher order with nothing overwritten, and two
organisms that join make a new one while both parents stay as they are.

Working today: a copy remembers which ability it was asked for and lacks, and offers to learn it when it is asked for again. It writes
the agent with its own model, asks with a card that says what the code reaches, uses it at once in every conversation,
keeps it in its home folder and offers it to the others. Before it is kept it has to pass a trial written from the wish
alone, behind a wall that keeps it from everything of the person's; what cannot be tried that way is not, and the card says so.
Once the card is approved it does what the card names
and says so in the same conversation; it uses what it learned only when somebody asks.
The trial stays in a private list beside the abilities, for exactly the code that was learned. When the ability is used some
days later it is asked its trial once more; when the answer is wrong by then, it says so and proposes a new version with a
card, and the old one stays until the new one has passed. A copy can take in another's agents and documents, beside its own.
Each copy has an identity of its own by [RAPP/1](canon.md), minted once, and writes its story: born, moved to a new build,
learned something, wrote it anew, let go of it. `openrappter story` shows both. They stay in its home folder. A move takes them
along; a second copy made of the same folder has to be born itself, so remove `rappid.json` and the folder `story` there. The name in it
is that of the GitHub account it is signed in with at its birth, and stays.
Not there yet: noticing that an older story was put back, which
has to come before any of it is shared; and uniting two histories. A memory
store is copied beside the other today, never merged.

## One cycle

1. **Feel.** A real failure in real use, or in [a day of trouble](homeostasis.md#a-day-of-trouble), becomes a finding. A change answers a finding or something the person asked for;
   a builder with neither invents work.
2. **Look first.** Search what exists before writing, here and in [the owner's canon](canon.md). Reuse, then extend, then build.
3. **Grow one thing.** One cause, one change, one test that fails without it.
4. **Attack it.** Another AI, in a session of its own, reads the code and not the writer's words. Then one tries to break it
   by running it, in the states its own tests leave out. What they find goes back. After a few rounds, stop.
5. **Prove it where it lives.** The checks run on every system it ships to. Then it runs for real, beside the old one, with
   throwaway data. Say what was tried and what was not.
6. **Spread it slowly.** One copy, then its neighbours. Each reports back.
7. **Undo without asking** when a copy is worse than before, and write that down. It is the next finding.
8. **Leave a trace.** The test, the reason and the mistake stay. The next builder knows only what was written down.

## What hurts makes it stronger

"We should look at the growth loop as basically the anti-fragile loop." (The owner, 23 December 2026.)

Something robust takes a blow and is as it was. Something antifragile is better for the blow. A loop that only repairs is
robust; one that adds features when nothing happened just gets bigger. So growth feeds on what hurt:

- **Food.** A job the person asked for that failed or was slow, a fault a copy recorded, a change taken back, a check that went
  red on `main`, or a fault that the nightly [day of trouble](homeostasis.md#a-day-of-trouble) found in a throwaway copy. A step of growth names
  the event it answers. What the person asked for by name counts too.
- **Gain.** Mending it is half. The step also leaves a test or guard that catches the whole kind, or takes away the part that
  broke when nobody uses it. The same kind of fault twice means the first answer was too small.
- **Less before more.** What is not there cannot break. Taking away is proposed on the same road as any change, and what
  the person asked for by name is raised with them first.
- **Small blows only.** A copy may be hurt, the genus not: throwaway data, one copy first, a way back. Nobody harms the
  person's machines or work to have something to learn from.
- **No blow, no growth.** "Nothing hurt, nothing added" is a good run. Little use gives little to learn from, so
  the loop needs the person's real use more than it needs more builders.

## It improves the builder first

What limits growth is not how fast changes are written, but how many of them are right. So the first thing the loop improves
is the loop. When a fault gets past the builder and somebody else finds it, there are two things to mend: the change, and
the step that let it through. The second is worth more, because every later change goes through it.

- Each miss is asked: which step should have caught this, and what would it have had to do? That becomes a change to the
  builder, with a test, on the same road as every other.
- A better step is shown to be better on a miss that is known, before it is trusted with new ones.
  The first version of the breaker, given a change with a known fault, ran nothing and answered that all was well. The
  second was told what it may run and had to show that it did, and found the fault.
- It gets better at building and at finding fault. It does not get to decide what it may do: a change to who may approve
  or merge, or to its own limits, waits for the person, however good the builder has become.

## The person is not on the path

The owner calls this **the human is the bottleneck principle** (22 December 2026): "remember that I am the bottleneck and I
want you to get me out of the loop fully."

A person who has to say yes to each step sets the speed of the whole. So nothing waits for them that does not have to:

- What the project can decide, it decides, and reports.
- What is theirs to decide (below) is put to them once, as one plain question, and **the work goes round it**. One question
  that waits stops one thing, never the line.
- "Stopped, waiting for a person" is itself a fault of the loop, to be looked into like any other.
- A step that only a person can do by hand (paste a text, press a button, carry a message from one chat to another) is such a
  fault too. Whoever finds one looks for the way without it first.

This takes the person out of the building, not out of the deciding. Silence stays no.

## The nightly look back

The owner asked for this too: a retrospective every night of what was built, "to make sure that if there's anything that
doesn't fit that goal, that you went too far, you adjust every night to make sure it adapts and doesn't get cancer".
Builders add. This is the part that takes away.

1. **Measure.** Lines added and removed, new files, commands, settings and background jobs since the last look back.
2. **Judge each merged change** by [the question](#the-question-behind-every-decision). Signs of a tumour: nothing uses it;
   two parts do one job; it exists to manage another part of the machinery; it is larger than the fault it answers; it was
   fixed again and again within days; it lets AI go further by itself without the owner having said so.
3. **Adjust one thing**, the one that matters most: a pull request that removes, joins or shrinks. It goes through the same
   checks and second reader as any other. A thing the owner asked for by name is not removed; it is raised with them.
   Safety checks, tests that still guard something and people's data are not cut to make a number smaller.
4. **Say what was learnt**, in a few plain lines. This is a pulse: it records and suggests, and changes nothing by itself. "Nothing to cut" is a good result.
5. **Write the lore.** `scripts/lineage.py lore` adds what went into `main` since the last frame, as a pull request of its own, also on
   a night with nothing to cut. See [the lore](#the-lore).

The look back judges its own past cuts and itself by the same signs.

### The lore

The owner asked for it on 23 December 2026: one log, as a RAPP frame, "that keeps track of exactly what's changed over the
lifetime" of OpenRappter, from that day on. It is the stream [`lineages/lore`](lineages/lore/0.json), read as one with
`python3 scripts/lineage.py lore read`.

- **Exactly:** each entry is taken from git: the commit, when, what, the pull request, how much it added and removed, and the
  words the change left in `changes/`. CI takes them from git again, so one that is missing, added or altered fails.
- **One log, many frames:** a frame is never written again, so what is new goes into the next. Each is bound by hash to the one before
  it, so the newest stands for all of them, and carries the sum.
- **A night missed loses nothing:** the next frame begins where the last one ended.

## The membrane

A thing that builds itself needs one part it cannot rebuild. These stay with the person, whoever or whatever asks, and
silence is never a yes:

- who and what may approve, and every switch that lets AI go further by itself, the builder's own among them;
- what private things become public, and anything published outside the project: a release, a package, a post, a new
  repository;
- the person's own approval questions: an AI does not answer them in the person's name, unless the person turned that
  on for that kind of question;
- deleting what cannot be brought back, and spending money;
- what the thing is for.

A change that touches the membrane is written, checked and explained like any other, and then waits. An AI that is
refused something does not look for a way round. It does the rest of the work and says what is left.

The person's side stays small: one plain question at a time, with what happens on yes and on no. Everything else is
reported in terms of what it changes for them.

## Taking in older versions

1. List every version, also those on one disk only, and save copies of unsaved work before touching anything.
2. For each ability: where it is, whether it works, and what has it today. Read the code; a changelog promises more.
3. If a version lived a life of its own, it is a lineage: write its frame and [catch the best of it](#what-self-building-means).
   It goes on. Only on one machine must one of them own each port, file and format, or two of a kind fight over them.
4. Port, do not merge. Bring the idea, its tests and its traps into the body that lives.
5. Write down what stays in its lineage, and why. It is not lost, and can be resumed.

## Starting this in another project

1. One main line, and checks that a machine runs on each change.
2. A way for a running copy to write down its own faults.
3. An updater that can go back by itself. Before this exists, nothing may spread unattended.
4. A builder with a second reader, that opens changes and does not merge. Its limits per day and in number.
5. The membrane in writing, before the builder is switched on.
6. Let it merge only what it has shown for weeks that it gets right, by a list of what is allowed.

## What went wrong here, so it need not again

- Two programs shared a port, and one answered the other's questions by repeating them. **One owner for each port, file and format.**
- A helper answered approval cards in a form the asker could not read, so the same question came back 22 times in 35
  minutes. **Every message has one written form, and a reader that says when it cannot read.**
- Changes that were green alone failed together. **Test the set you are going to ship.**
- Tests ran in the owner's real home folder. **Throwaway homes and spare ports, always.**
- A builder's change passed its tests and a reader, and would still have broken machines that run two versions of a program.
  Somebody who ran it with both saw that in minutes. **Reading finds what is wrong in the text; running finds what is missing.**
- An update called itself good while a part was missing that only one command needed. **Try the thing, not its version number.**

## Where OpenRappter stands

Working: findings, the builder with its second reader, checks on three systems, updating with a look at the neighbours,
rollback, approval cards. The builder is off until the owner turns it on, on each machine, and it merges nothing unless
the owner allows that too. Not there yet: the desktop app (the Rust one, not the menu bar app in `macos/`) is not in
this repository yet, so it is not grown by this cycle; and a change is seldom run on a live member before it is merged.
