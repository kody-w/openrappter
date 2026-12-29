# The stack, from OpenRappter down to one agent.py

```
  You, an app, another AI
        |  POST /chat                     the one door, the same at every level
  A raptr         one AI in one file, named by its guid; several can be there at once
        |
  OpenRappter     what loads them, so that nobody has to do it by hand, and keeps it all alive:
        |         conversations, approval cards, channels, voice, the pack
  Brainstem       the grail: the base. Never edited; what is put over it can always be taken off again
        |
  RAPP            the standard: what an agent file, a card, an identity and a message are
        |
  agent.py        one file, one ability. The same file runs in OpenRappter and in a Brainstem
```

**OpenRappter is built on the Brainstem.** It is what is loaded and unloaded over it, by the rule of
[grail-layers](https://github.com/kody-w/grail-layers): the Brainstem stays the base, everything else goes over it, and if that
breaks, the plain Brainstem is still there. The owner, 29 December 2026: "hotloaded and unloaded over a core brainstem".

```sh
raptr load              # which rappters there are, which are loaded, and their guids
raptr load maker        # over your Brainstem from the next message, beside those that are there, without a restart
raptr unload maker      # that one out again; without a name: the plain Brainstem
```

- **It only adds.** Each AI is one file of its own in the Brainstem's `agents/`, which the Brainstem reads anew for every message.
  `brainstem.py`, `soul.md` and every file that was there stay byte for byte. Of two agents with one name, the Brainstem's own stays.
- **It is checked at once.** The Brainstem is asked what it took. If it did not take it, or an agent of its own stopped working, or it
  answers a call that is not for it, everything is put back.
- **It comes out whole**, also while the Brainstem is down.
- **Limits are not dropped.** A rappter with limits that only OpenRappter keeps (`--without`, `--ask-first`) is not loaded there, and one that
  gets such a limit while it is loaded comes out at once, also a copy that was put there by hand. A limit that was written into the
  settings by hand is seen within five minutes while the gateway runs.
- **What cannot come along is named**: skills, handoffs, built-in agents, an agent whose package is missing.

## The traits of a raptr

> Each of what is built over the brainstem should be able to be loaded over a grail brainstem by hand and it still works. And then the
> state for all of these different ais gets hotloaded over the grail by the guid in the brainstem.json chat transcript, so each call is
> designated for one hotloaded raptr rar over the brainstem.
>
> The owner, 29 December 2026

**1. It works by hand.** `zz_raptr_maker_agent.py` holds who the AI is, its guid and its agents, and needs nothing of OpenRappter. Copy it
into the `agents/` of any Brainstem and it is there from the next message; delete it and it is gone. It carries its code, never what it was told.

**2. Its guid calls it.** By the rule of the RAPP grail (`rapp_swarm/function_app.py`), a call names a guid as `user_guid`, as the first
message of its transcript, or as a message that is only the guid. That is the whole signal: the transcript is the Brainstem's own
`brainstem-chat-….json`, no state travels in it, and the guid says which AI and which memory are loaded for this one call.

| The call names | Who answers |
|---|---|
| the guid of a raptr that is there | that raptr, with its agents and its memory |
| nobody, in a conversation (`session_id`) whose transcript named one before | that one, also after a restart: the page sends only the newest messages |
| nobody | the only raptr there, or the plain Brainstem when there are several or none |
| another guid, or the grail's own word for nobody (`c0p110t0-…`) | the plain Brainstem |

**3. Its code and its data are its memory**, and nobody else's. See the next section.

A guid says who is meant. It is no password: whoever may talk to the Brainstem may name any guid.

## The home of an AI

> Data and code hotload over the brainstem is the memory of that specific ai. It's not for the OpenRappter's memory, it's for the ai
> building on it.
>
> The owner, 29 December 2026

| What | Where |
|---|---|
| its data: what it was told and what it stored | where the grail keeps it: `memory/<guid>/` in the Brainstem's storage |
| its code, read anew for every call | `~/.openrappter/rappters/<name>/agents/`; copied by hand to a computer without it: `raptrs/<guid>/agents/` in the Brainstem's storage |
| its guid | `guid` in its home, made once |
| its history: a chain of RAPP/1 frames, one for each thing it learned or remembered | `story/` and `rappid.json` in its home |
| the bytes to every frame, so any entry can be brought back | `kept/` in its home |

- **Presence is ability; what was stored stays** ([Thought Contracts](https://kody-w.github.io/thought-contracts/paper.html)). In its
  own calls the AI knows the Brainstem's shared memory and its own, as in the RAPP grail, and the Brainstem's memory agents write to its own.
  The file sets the guid for them, not the model, to the end of the call, on threads they start, and also when an agent does not ask for it.
  Files that they save by name go to `memory/<guid>/files/`. No other AI is shown its memory, and the plain Brainstem is not either.
- **The chain is its identity and its clock** ([Frame Chains](https://kody-w.github.io/frame-chains/paper.html)). Each frame names the one
  before by its hash, and a chain that does not hold is told and never mended. It holds up neither a load nor an unload.
- **Undoing is one more frame, never an edit** ([Living Holograms](https://kody-w.github.io/living-holograms/paper.html)).

```sh
raptr story maker                  # its whole history
raptr story maker --back-to 12     # its code and data as they were at entry 12; what came after stays in its history
```

Limits: an agent that writes to a file of its own choice, and not through the Brainstem's storage helper, is outside of this. What it
stores in a named share (`share_name`) is its own, but not in its history. A file over 20 MB is named in the history but not kept, and going
back leaves it as it is. A long saved chat that is imported on a computer where it was never held has lost its first message by the time it is
sent: name the guid again. Forgetting is an entry too, so what was forgotten can still be brought back from `kept/`.
The frames are written by OpenRappter: where the file was copied by hand, each step waits in `pending/` and no chain is made there. A
newer file put in its place brings its newer agents. The same
file on two computers is one guid with two memories that do not know of each other.

The Brainstem's storage helper, and Python's threads and thread pools, are wrapped in memory, never on disk, until the Brainstem starts
again. For a call that names no raptr they do what they always did. The Brainstem's own agents have two gaps, because a thread does not say
whose work it does: what a lasting helper of theirs does after the answer went out, or on a thread or an event loop that ran before, counts as
the plain Brainstem's; and a thread that one of their files starts in a call stays with that AI. A thread pool has neither gap.

**Synapse** stands beside this and is not a layer of it: it holds many Brainstem homes at one address, and a chat names its home
with a `user_guid` too. Use it when two callers must not be able to reach each other's memory.

## What each level owns

| Level | Owns | Never does |
|---|---|---|
| OpenRappter | what is loaded over the Brainstem, conversations, approvals, channels, other computers | edit the Brainstem |
| Brainstem | its soul, its `agents/`, its memory | know that OpenRappter exists |
| Synapse | which home a caller may reach, and nothing left behind after a call | share memory between homes |
| RAPP | the formats | run anything |
| agent.py | one ability: `name`, `metadata`, `perform()`, maybe `system_context()` | need to know who runs it |

OpenRappter also starts an installed Brainstem again when it stops (`infra/brainstem-keepalive.ts`).

## One message, from top to bottom

This is how the gateway answers today: with an engine of its own that mirrors the Brainstem's. See [Not there yet](#not-there-yet).

1. A message comes in at `/chat`. Who sent it makes no difference to its form.
2. OpenRappter looks at `~/.openrappter/agents`. New or changed files are loaded once; the rest is known by its sha256.
3. Agents with a `system_context()` say what they know, as memory agents do.
4. The model picks an ability. The model is a setting, not a level: changing it changes nothing below.
5. The ability runs. A built-in one runs inside. An agent.py gets a Python process of its own: the arguments go in, the answer comes out.
6. The answer goes back with `agent_logs`, which say what ran.

## Where the engine comes from

| From | What it gave |
|---|---|
| The Brainstem | looked at anew for each message; a bad file costs only itself; `system_context()`; the storage names |
| The Python edition | the names that agent files import, without packages; its memory file, so both remember the same |
| The desktop app | one process for each call, a time limit, and only the exact bytes that were looked at |
| This gateway | approval cards, built-in agents that keep their names, versions chosen from the pack |

The code is `typescript/src/agents/python.ts` and `python-host.ts`.

## Rules

- An agent.py has the rights of the person who runs OpenRappter. It is trusted because it was put in the folder: chat cannot write there.
- A file that came from another computer stays off until a person chooses its version here, by command or with "Use it" on a card.
- An agent can import your own `.py` files beside it. A helper from another computer is not imported, and a folder of helpers is not either.
- A package that is missing is named and not installed.
- A RAR card carries its agent.py. Pressed into a gist it is a snapshot that any level can take the file back out of.

## Not there yet

- **The gateway still thinks with its own engine** and not through the Brainstem below it, so a rappter that you load is met at the
  Brainstem's own page and `/chat`, not yet in `raptr`. The aim is one: a conversation in OpenRappter goes down to the Brainstem with the
  rappter over it, and the engine here answers only when no Brainstem does.
- The gateway does not load anything over the Brainstem by itself yet. `raptr load` does.
- **Inside OpenRappter's own engine** a rappter's agent.py still uses the memory all agents there share, not its own.
- An entry says what changed, but not yet through which agent or for whom, so it can be brought back but not replayed as the tiles of
  Living Holograms can.
- Synapse homes have their own runner. The aim is this one, pointed at a home's `agents/` and `memory/`.
- OpenRappter cannot yet take an agent out of a card by itself: the file has to be put in the folder.
