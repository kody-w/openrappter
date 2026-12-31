The law above it, already in force: RAPP/1 (one POST /chat, the frozen wire, the Grail kernel is never edited) and the RAPP Constitution (one file is the agent, the documentation and the contract). OpenRappter's constitution stands below them and holds only what is OpenRappter's own.

Facts, each measured on 31 December 2026:
1. OpenRappter's TypeScript engine gave 1 of the 25 answers of the Grail's conformance suite. After the repair it gives 24. The last difference: it also lists its built-in agents.
2. In the Python Brainstem a guid in the call chose which AI, agents and memory are loaded. In the TypeScript engine it did not, until today. Now what one engine keeps in an AI's room, the other one knows.
3. An agent file moved into a folder is there for the next call in both engines, without a restart. Moved out, it is gone.
4. A test failed today because a branch lacked a repair that main already had. Looking showed it. Calling it flaky would have hidden it.
5. An agent that watches the internet connection was read by an outside reader before it was merged. The reader found 11 faults, and a damaged notes file would have stopped it for good.
6. The AI service for this account is closed until this evening. Everything today was done with a local model or with none.
7. The owner, today: "the typescript engine needs to be at functional grail parity otherwise its not rapp/1 and brainstem compliant", and that this must be clear and required for all work from now on.
8. An update of this computer waited for three days, because a request to use it had never been answered. The program did not answer it by itself.

The draft, after the objections were heard:

## The articles

Each has a rule, and a check that a machine runs and that fails when the rule is broken. A rule nobody can check is not in here.

### 1. The Grail's answer is the right one

Every engine of OpenRappter that answers `/chat` answers the Grail's conformance suite as the pinned Grail does. The only difference allowed is
one that adds: all that the Grail says is still there, unchanged, and what is more is named beside the test with its reason.

*Check:* `typescript/src/gateway/__tests__/grail.test.ts`, "the Grail answers, and so does this engine"

### 2. One file works everywhere

An `agent.py` that works in one engine works, byte for byte the same, in the other and in a plain Brainstem where somebody put it by hand.
Nothing an agent needs may exist only in OpenRappter. (The test runs the files in this engine and holds the answers against the pinned Grail's.
By hand over a Brainstem: `examples/convention/convene.py hands`.)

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

