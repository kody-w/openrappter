# Growth: how software that builds itself is grown

A pattern for any project that AI builds without a person at the keyboard. OpenRappter is grown this way. The person
uses the thing and says what it is for. The AI does the building.

The picture is synthetic biology: you do not assemble the organism, you set the conditions, add a catalyst and select.
The picture only helps to remember the parts. What counts is the right-hand column.

| In a living thing | In the project | In OpenRappter |
|---|---|---|
| **Genome** | One main line. Every copy is built from it, and nothing else is the truth. | `main` |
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

## One cycle

1. **Feel.** A real failure in real use becomes a finding. A change answers a finding or something the person asked for;
   a builder with neither invents work.
2. **Look first.** Search what exists before writing. Reuse, then extend, then build.
3. **Grow one thing.** One cause, one change, one test that fails without it.
4. **Attack it.** Another AI, in a session of its own, reads the code and not the writer's words. Then one tries to break it
   by running it, in the states its own tests leave out. What they find goes back. After a few rounds, stop.
5. **Prove it where it lives.** The checks run on every system it ships to. Then it runs for real, beside the old one, with
   throwaway data. Say what was tried and what was not.
6. **Spread it slowly.** One copy, then its neighbours. Each reports back.
7. **Undo without asking** when a copy is worse than before, and write that down. It is the next finding.
8. **Leave a trace.** The test, the reason and the mistake stay. The next builder knows only what was written down.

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

A person who has to say yes to each step sets the speed of the whole. So nothing waits for them that does not have to:

- What the project can decide, it decides, and reports.
- What is theirs to decide (below) is put to them once, as one plain question, and **the work goes round it**. One question
  that waits stops one thing, never the line.
- "Stopped, waiting for a person" is itself a fault of the loop, to be looked into like any other.

This takes the person out of the building, not out of the deciding. Silence stays no.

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
3. Choose one body to keep. One window, one mind, one history, one updater. Two of a kind fight over the same files and ports.
4. Port, do not merge. Bring the idea, its tests and its traps into the body that lives.
5. Write down what is left behind, and why, so nobody digs it up again.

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
