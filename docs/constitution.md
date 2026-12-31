# The OpenRappter Constitution

**Status: DRAFT. It is in force from the moment the owner merges it.** From then on it binds every change, whoever makes it: a person, Claude,
Copilot, or OpenRappter itself.

> this is our differntiator … the typescript engine needs to be at functional grail parity other wise its not rapp/1 and brainstem compliant
>
> yes make this clear and required going forwrad for any forward work
>
> The owner, 31 December 2026

## What stands above it

1. [RAPP/1](https://github.com/kody-w/rapp-1/blob/main/SPEC.md) and [its constitution](https://github.com/kody-w/rapp-1/blob/main/CONSTITUTION.md): the wire, and that the Grail is never edited.
2. [The RAPP Constitution](https://github.com/kody-w/RAPP/blob/main/CONSTITUTION.md): the file is the agent is the documentation is the contract.

This page repeats none of that. It holds only what is OpenRappter's own. Where it says otherwise than those two, it is wrong and they count.

## The articles

Each has a rule, and a check that a machine runs and that fails when the rule is broken. A rule nobody can check is not in here.

### 1. The Grail's answer is the right one

Every engine of OpenRappter that answers `/chat` answers the Grail's conformance suite as the pinned Grail does. The only difference allowed is
one that adds: all that the Grail says is still there, unchanged, and what is more is named beside the test with its reason.

*Check:* `typescript/src/gateway/__tests__/grail.test.ts`, "the Grail answers, and so does this engine"

### 2. One file works everywhere

An `agent.py` that works in one engine works, byte for byte the same, in the other and in a plain Brainstem where somebody put it by hand.
Nothing an agent needs may exist only in OpenRappter. The test runs the files in this engine and holds the answers against
the ones the pinned Grail gave. It starts no Grail itself. Whoever changes how agent files are run also runs `examples/convention/convene.py same`, which
asks both and compares every answer to the letter.

*Check:* `typescript/src/gateway/__tests__/grail.test.ts`, "a delegate is one agent.py: named by its guid it speaks, moved out it is gone, and it needs no model to do its work"

### 3. Moving a file is the only switch

A file put into a folder is there for the next call, and one taken away is gone: no restart, no list, no installing. A guid in the call says which
AI, which agents and which memory are loaded for that one call, and nothing else comes along.

*Check:* `typescript/src/gateway/__tests__/named.test.ts`, "a folder that is moved in is loaded for the next call, and one that is moved out is gone"

### 4. One AI, one room, one memory

What an AI keeps lies in the room of its guid, as plain files, and is the same whichever engine was asked. No AI reaches the room of another. A
guid says who is meant, and is no password.

*Check:* `typescript/src/gateway/__tests__/named.test.ts`, "each has a memory of its own, where the Brainstem keeps it, and no agent reaches another one"

### 5. The work goes on without a model

What an agent file can do, it does when no model answers, and jobs go on by the clock. A model is there to judge, and only what needs
judgment waits for one.

*Check:* `typescript/src/cron/automation.test.ts`, "is done by the agents it names, and no model is asked"

### 6. The yes is the person's

Before something is deleted, sent, spent or switched off, the person says yes to exactly that. No model, no agent and no other AI says it for them.
Time that passes is no yes, and a card that was withdrawn or has lapsed is none either.

*Check:* `typescript/src/security/ask-first.test.ts`, "declines withdrawn and expired cards, even if an answer exists"

### 7. Nobody has to know any of this

Whoever uses OpenRappter asks for things in their own words. They need no guid, no engine and no command. What it says it can do, it does when it
is asked for in just those words.

*Check:* `typescript/src/gateway/plain.test.ts`, "tells in a chat what works without an AI, and does every line of it"

### 8. A rule has a check, or it is no rule

Every article here names a test that is there and runs. Whoever takes a test away, renames it or skips it has changed the article, and is stopped.

*Check:* `typescript/src/constitution.test.ts`, "every article names a check, and that check exists"

## Before a change is merged

1. Does it work in both engines, and by hand over a plain Brainstem? If not, it is not done.
2. Can it be switched by moving a file? If it needs a registry, a restart or an install, look once more.
3. What does it do when no model answers?
4. Does it do something the person did not say yes to?
5. Was it seen working in a run? Say what was not tried. A test that fails is looked into before anybody calls it chance.
6. Did somebody read it who did not write it?

These six are asked by whoever reviews. No machine can answer them all, and that is why they are not articles.

## Changing this page

Only the owner changes it, by merging a pull request that says which article changes and why. An AI may propose, and never merges such a change
itself, also when every check is green. A check may be made stricter by anybody. Making one weaker is a change of the article.

## How it came about

It was written by a convention that ran on what it describes: six delegates, each one `agent.py`, loaded by guid in the TypeScript engine, and
then the same six files put by hand into an unchanged Python Brainstem and taken out again. What each said is in
[the record](convention/README.md), and it can be held again: `examples/convention/`.
