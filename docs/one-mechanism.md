# One mechanism where one will do

> Challenge wasteful or redundant previous designs, and document where it makes sense to align different mechanisms that evolved
> in different areas that do the same thing.
>
> Think of code as its own memory: code/memory first design.
>
> The owner, December 22, 2026

What came before is intent, not a fixed plan. This page says where two things do one job, what each does that the other
cannot, and which should give way. Written on December 22, 2026 by reading the code. Nothing here was measured by running
it unless it says so.

## The rule

1. **Same job, same place:** keep one. The one that stays takes over what only the other could do, then the other goes.
2. **Same job, different place:** share the format and the code that does it, and keep two callers.
3. **Different job, same words:** rename one.
4. **A niche has to be shown.** Name a situation in which the other one fails. "It was built for something else" is not one.

## Code is memory

An agent file is something the organism learned. A memory file is something that happened to it. Both are what it is now,
both have a past, and both should be kept, moved, merged and undone the same way. So the unit is a **home**: a soul, its
agents and its memory under one id, with one history.

Two differences are real and stay:

- **Code acts.** Loading code from someone else needs a check and a yes. Reading a memory does not run anything.
- **Memory is private.** Code may be public. A home is therefore shared in parts, never as a whole.

## Keeper and Synapse

[Keeper](../keeper/README.md) files agents in a RAR, loads decks and looks after the Brainstem. Synapse was a host that
answered for many Brainstem homes at one address. It left main when main was restored on December 14 (`20996cc1`) and is
kept on `archive/public-main-pre-reset-20261214`, in `src/synapse*.rs` and `synapse/worker.py`.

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

**One thing to settle first.** Main still reads Synapse's folders (`typescript/src/lan/healers.ts` looks in `synapse/packs`
and `synapse/homes`), though nothing in main writes them. Either homes come back as the shared format, which this page
recommends, or that code goes. Bringing back all of Synapse is not recommended: main needs the home, not the host, until
two callers on one machine need keeping apart.

## Other places where one would do

| Job | Done by | Keep | Why, and what must not be lost |
|---|---|---|---|
| Keeping the Brainstem running | the gateway (`infra/brainstem-keepalive.ts`); Keeper (`supervise`); a launchd job on some Macs | the gateway where it runs, else Keeper | The gateway and Keeper do not read each other's start marker, and start it with different commands. When it stops, both can try. Keeper is still needed where there is no gateway |
| Keeper itself | `keeper/` here; the older kody-w/rar-keeper, four files behind | `keeper/` here | its README already says so. The old repository still offers its own installer and the same version number, 1.0.0 |
| Learning a new agent | LearnNew 3.5 in RAR; LearnNew 2 in two other repositories; one in Python and one in TypeScript here | RAR's, which tests before it keeps | five files from 603 to 2,403 lines. The TypeScript one makes agents this gateway loads in-process, so that output has to be carried over first |
| Reading and writing RAPP/1 frames | five versions of `rapp.py` in the public repositories, and separate code in others | the one in kody-w/rapp-1 | a pinned copy is right for something sealed. Anything not sealed should follow the reference |
| Moving to another machine | Keeper `carry`; brainfreeze; eggs | an egg as the format, `carry` as the hand | brainfreeze carries conversations and `carry` does not. Neither keeps the rappid |
| Uniting two histories | this repository's ledger; the hive profile in RAPP | both, for now | the ledger lists what is where and needs nobody's signature. The hive profile decides what is accepted and does. They already share the rule that nothing wins by arriving last |

## Order

1. **One keeper of the Brainstem.** Small, and it removes a real race.
2. **The home as one written format**, with one history for code and memory. Everything else rests on it.
3. **Keeper loads a deck into a home.** That also lets a frame wake beside the deck in use (#767).
4. **One LearnNew**, once a home can hold and undo what it learns.
5. **Synapse's isolation**, when two callers on one machine need it.

Each step ends with something deleted. A step that only adds has not unified anything.
