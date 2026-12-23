# The stack, from OpenRappter down to one agent.py

```
  You, an app, another AI
        |  POST /chat                     the one door, the same at every level
  OpenRappter     the companion: conversations, approval cards, channels, voice, the pack
        |  POST /chat (an equal, never a part)
  Brainstem       the grail: one mind, one home. Never edited, never needed by OpenRappter
        |
  RAPP            the standard: what an agent file, a card, an identity and a message are
        |
  agent.py        one file, one ability. The same file runs in OpenRappter and in a Brainstem
```

**Synapse** stands beside this and is not a layer of it: it holds many Brainstem homes at one address, and a chat names its home
with a `user_guid`. Use it when two callers must not see each other's memory.

## What each level owns

| Level | Owns | Never does |
|---|---|---|
| OpenRappter | conversations, approvals, channels, other computers, its own memory | edit, start for its own thinking, or ask a Brainstem behind your back |
| Brainstem | its soul, its `agents/`, its memory | know that OpenRappter exists |
| Synapse | which home a caller may reach, and nothing left behind after a call | share memory between homes |
| RAPP | the formats | run anything |
| agent.py | one ability: `name`, `metadata`, `perform()`, maybe `system_context()` | need to know who runs it |

The only tie that is not `/chat`: OpenRappter starts an installed Brainstem again when it stops (`infra/brainstem-keepalive.ts`).

## One message, from top to bottom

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

- Synapse homes have their own runner. The aim is this one, pointed at a home's `agents/` and `memory/`.
- OpenRappter cannot yet take an agent out of a card by itself: the file has to be put in the folder.
