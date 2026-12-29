# The stack, from OpenRappter down to one agent.py

```
  You, an app, another AI
        |  POST /chat                     the one door, the same at every level
  A rappter       one soul with its agents, loaded and unloaded while everything runs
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
raptr load              # which rappters there are, and which one is loaded
raptr load maker        # over your Brainstem from the next message, without a restart; the one before goes out
raptr unload            # the plain Brainstem again
```

- **It only adds.** A rappter's agents and its soul become files of their own in the Brainstem's `agents/`, which it reads anew for
  every message. `brainstem.py`, `soul.md` and every file that was there stay byte for byte. Of two agents with one name, the Brainstem's own stays.
- **It is checked at once.** The Brainstem is asked what it took. If it did not take who the rappter is, or an agent of its own stopped
  working, everything is put back.
- **It comes out whole**, also while the Brainstem is down. A file that somebody changed meanwhile is moved aside, not lost.
- **Limits are not dropped.** A rappter with limits that only OpenRappter keeps (`--without`, `--ask-first`) is not loaded there, and one that
  gets such a limit while it is loaded comes out at once.
- **What cannot come along is named**: skills, handoffs, built-in agents, and an agent.py that needs a file of its own beside it.

**Synapse** stands beside this and is not a layer of it: it holds many Brainstem homes at one address, and a chat names its home
with a `user_guid`. Use it when two callers must not see each other's memory.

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
- Synapse homes have their own runner. The aim is this one, pointed at a home's `agents/` and `memory/`.
- OpenRappter cannot yet take an agent out of a card by itself: the file has to be put in the folder.
