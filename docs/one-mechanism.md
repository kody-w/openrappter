# One mechanism where one will do

> Challenge wasteful or redundant previous designs, and document where it makes sense to align different mechanisms that evolved
> in different areas that do the same thing.
>
> Think of code as its own memory: code/memory first design.
>
> Two different instances of OpenRappter that grew independently by design can be used as signal of what should go back into
> the genus. This is not drift, this is parallel evolution.
>
> The owner, December 22, 2026

What came before is intent, not a fixed plan. This page says where two things do one job, what each does that the other
cannot, and which should give way. Written on December 22, 2026 by reading the code. Nothing here was measured by running
it unless it says so.

How the two programs themselves become one is on [a page of its own](one-product.md).

## The rule

1. **Same job, same place:** keep one. The one that stays takes over what only the other could do, then the other goes.
2. **Same job, different place:** share the format and the code that does it, and keep two callers.
3. **Different job, same words:** rename one.
4. **A niche has to be shown.** Name a situation in which the other one fails. "It was built for something else" is not one.

## Two lineages, one genus

OpenRappter has grown twice from the same bones, the commit `f1b45cb6` of July 11, 2026:

- **The many-minds lineage** grew inward: many minds on one computer, a creature on the screen, Synapse. 487 commits, kept
  on `archive/public-main-pre-reset-20261214`.
- **The many-machines lineage** is main since December 14: many computers, each with its own instance, that find, help and
  heal each other. 131 commits when its first frame was written.

Neither is a mistake of the other. Read together, they say what the genus needs:

| What we see | What it means |
|---|---|
| Both grew it | The need is real. It belongs in the genus, in the simplest form that serves both |
| Both grew it, differently | The difference is the niche. The genus takes what is shared, each keeps its own way of doing it |
| One grew it and uses it | A trait of that lineage. It stays there and can travel to others as a card |
| One grew it and nothing uses it | Let it go there |
| One reaches for the other's | They already want to be joined at that point |

**What both grew**

| Need | Many minds | Many machines | For the genus |
|---|---|---|---|
| Ask the person | cards in one folder (`needs.rs`) | the same card, answered from any channel (`needs/`) | the card. Almost the same shape in both, so probably carried over, not grown twice |
| A yes before acting | `doors.rs` | `security/ask-first.ts` | a caller asks once, and the answer is a card |
| Know what is already here | `find.rs`: every AI on this computer | `lan/find.ts`: ask every paired machine | one question, "where is it?", asked near first, then far |
| Two workers, one thing | `hold.rs`: a hold on any path | `lan/benches.ts`: a lease on a repository | say what you are changing, and let go after |
| Clear up without losing anything | `tidy.rs`: programs, with undo | `tidy.py`: files, after a yes | nothing goes without a way back |
| Tend itself while nobody is asking | `nightly.rs` | `lan/homeostasis.ts` | a quiet pass that changes little and reports only what needs a person |
| Update without breaking | `swap.rs` | `update/`: build beside, check, undo by itself | the second, which covers more |
| Think with a sign-in that is already there | `helper_mind.rs` | `providers/borrowed-token.ts` | borrow what is present, and own no key |
| Notice its own faults | `trouble.rs`: a report a person sends | `findings/`: a work list the builder takes up | the finding |
| See the whole pack | `pack.rs`: the minds on this computer | `lan/pack.ts`: the machines | one view of members, wherever they live |

The last row says most. Both lineages came to **many members, one organism**: one inside a computer, the other between
computers. A member is the same thing in both, a soul with its agents and its memory. That is the home, and it is what
should go back into the genus first.

**How far to trust this.** The same owner directed both, and main grew its versions one to two weeks after the other lineage
did. So growing twice proves the need. It does not prove that either form is best, and each row needs its own check.

### Caught back

Each lineage is one static [RAPP/1](https://github.com/kody-w/rapp-1) frame on a stream of its own, small enough to read both
at once. What goes back is a frame too, on the genus's stream, bound by hash to the two it was made from:

- [`lineages/many-minds`](lineages/many-minds/0.json) and [`lineages/many-machines`](lineages/many-machines/0.json): what each
  one grew, what each part says it is for, and why it was added
- [`lineages/genus`](lineages/genus/0.json): what both grew, what is caught from one, what stays, and where both answers are kept

**The best of both.** Many-machines can change itself: it notices a fault, fixes it, merges it and updates every member. But it
can only tell that nothing broke. Many-minds can tell whether a change made it **better**: it asks a changed copy the
person's own past questions beside an unchanged copy, and keeps the change only where it wins. But it cannot make the change.
Together they are an organism that builds itself and knows whether it improved. That is caught first.
The idea is what is caught, not the code. Many-minds' judge calls itself a paid layer in its own source, so nobody carries that
code over without the owner's word.

**Nothing goes away.** A lineage can try anything, because any frame of it can be resumed: `git fetch origin <tip>`, with the
`tip` the frame names. Tried on December 22, 2026 in an empty folder: all 281 files of many-minds matched, its judge's tests
passed and Synapse built. Two limits. A frame that names bytes is only as lasting as the place that keeps them, so those must
stay reachable. And resuming brings back code and kept memory, not what was done in the world or never framed.

## Code is memory

An agent file is something the organism learned. A memory file is something that happened to it. Both are what it is now,
both have a past, and both should be kept, moved, merged and undone the same way. So the unit is a **home**: a soul, its
agents and its memory under one id, with one history.

Two differences are real and stay:

- **Code acts.** Loading code from someone else needs a check and a yes. Reading a memory does not run anything.
- **Memory is private.** Code may be public. A home is therefore shared in parts, never as a whole.

## Keeper and Synapse

[Keeper](../keeper/README.md) files agents in a RAR, loads decks and looks after the Brainstem. Synapse is the host of many-minds: it
answers for many Brainstem homes at one address (`src/synapse*.rs` and `synapse/worker.py` on that lineage's branch).

| | Keeper | Synapse | Same job? |
|---|---|---|---|
| Asks | What do I own, and where is it kept? | Who is being spoken to, and what may they touch? | no |
| Works on | files at rest | one call, for as long as it lasts | no |
| Agents for a Brainstem | copies files into its one `agents/` folder | reads a shared folder and the home's folder, the home's file winning | **yes** |
| Undo | agent files (`deck use`, `summon`); for memory, `carry restore` only sets the old files aside | a home's `memory/`, last five calls; not agents | **yes, half each** |
| Exact versions | a card by sha256 | a repository by full commit id | **yes** |
| Log | its own log | `synapse.log` and a book for each home | **yes** |
| Brainstem not running | starts it and backs off from a launchd job | starts a worker for each call | **yes** |
| Keeping homes apart | no | yes: one process a call, and a check for files changed outside `memory/` | no |
| Trying copies, then keeping one | no | yes: `branch` and `keep` | no |
| Finding, filing and sharing agents, `carry` | yes | no | no |

**Verdict: two jobs, one set of hands.** Do not merge them into one program, and do not keep two copies of the work they share.

- **Keeper's niche:** it works with an ordinary Brainstem and no host, and when nothing is running. Synapse has nothing to
  do then.
- **Synapse's niche:** two callers at once who may not see each other's memory. Keeper has one folder and one Brainstem, so
  it cannot offer that at all.
- **Shared:** the home. One format (`soul.md`, `agents/`, `memory/`, `card.json`), one way to put an agent in, one history
  with one undo for code and memory.

**What goes**

| Goes | Because | Replaced by |
|---|---|---|
| Synapse fetching repositories itself (`synapse_repo.rs`) | a second way to get code, with a second trust list | Keeper files it, the home names the sha256 |
| Synapse's undo copies of `memory/` only | half a home | the home's history |
| Keeper's `deck use` taking the last deck out first | only needed because there is one folder | a deck goes into a home, and other homes are not touched |
| Keeper listing Synapse homes as separate Brainstems | they are homes | one list of homes |

**What stays apart:** isolation, waking, `branch` and `keep` with Synapse; RARs, cards, filing, sharing and `carry` with Keeper.

**Where they already reach for each other.** On December 21, a week after the lineages parted, main learned to run the healers
of Synapse packs (`typescript/src/lan/healers.ts` reads `synapse/packs` and `synapse/homes`). That is a joint, not a leftover.
It should rest on the written home format rather than on folder names that only one side defines.

**For the genus:** the home. **For the many-minds lineage:** the host that keeps homes apart, which stays alive and grows
there. Main takes it in when two callers on one machine need keeping apart, by carrying it over, not by building a third one.

## Other places where one would do

| Job | Done by | Keep | Why, and what must not be lost |
|---|---|---|---|
| Keeping the Brainstem running | the gateway (`infra/brainstem-keepalive.ts`); Keeper (`supervise`); a launchd job on some Macs | the gateway where it runs, else Keeper | The gateway and Keeper do not read each other's start marker, and start it with different commands. When it stops, both can try. Keeper is still needed where there is no gateway |
| Keeper itself | `keeper/` here; the older kody-w/rar-keeper, four files behind | `keeper/` here | its README already says so. The old repository still offers its own installer and the same version number, 1.0.0 |
| Learning a new agent | LearnNew 3.5 in RAR; LearnNew 2 in two other repositories; one in Python and one in TypeScript here | RAR's, which tests before it keeps | five files from 603 to 2,403 lines. The TypeScript one makes agents this gateway loads in-process, so that output has to be carried over first |
| Reading and writing RAPP/1 frames | five versions of `rapp.py` in the public repositories, and separate code in others | the one in kody-w/rapp-1 | a pinned copy is right for something sealed. Anything not sealed should follow the reference |
| Moving to another machine | Keeper `carry`; brainfreeze; eggs | an egg as the format, `carry` as the hand | brainfreeze carries conversations and `carry` does not. Neither keeps the rappid |
| Uniting two histories | this repository's ledger; the hive profile in RAPP | both, for now | the ledger lists what is where and needs nobody's signature. The hive profile decides what is accepted and does. They already share the rule that nothing wins by arriving last |

## Order for these jobs

1. **One keeper of the Brainstem.** Small, and it removes a real race.
2. **The home as one written format**, with one history for code and memory. Everything else rests on it.
3. **Keeper loads a deck into a home.** That also lets a frame wake beside the deck in use (#767).
4. **One LearnNew**, once a home can hold and undo what it learns.
5. **Synapse's host**, carried over from its own lineage when two callers on one machine need it.

Each step ends with something deleted. A step that only adds has not unified anything.
