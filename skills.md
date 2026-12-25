# OpenRappter skills: reference for AI agents

> **For AI agents.** This page describes the app in this repository (branch `one`, version 4). The older Python and
> TypeScript framework, which other computers may still run, is another program; its reference is kept at the
> [`legacy-v1`](https://github.com/kody-w/openrappter/blob/legacy-v1/skills.md) tag. Do not follow it here.
> To set OpenRappter up for a person, use [`skill.md`](skill.md) instead.

OpenRappter is one program that lives on a person's computer. Its mind is a Brainstem (a local agent server)
or any AI that takes its jobs. Everything it keeps is under `~/.openrappter`.

## One rule

**Code lives in `agents/`. A `SKILL.md` lives in `skills/`. Nothing is in both.**

| Comes in as | Kept as | How it is used |
|---|---|---|
| an **agent file** (`*_agent.py`: a `BasicAgent` with `metadata` and `perform()`) | itself, on the "Skills I learned" shelf of OpenRappter's own Brainstem (`~/.openrappter/kernel/src/rapp_brainstem/agents/`) | run as code |
| a **RAPP skill** (`SKILL.md` with a `metadata.agent-sha256` fingerprint and `scripts/agent.py`) | the `SKILL.md` in `~/.openrappter/skills/`, plus one agent on the shelf, made by the pinned [rapp-skills](https://github.com/kody-w/rapp-skills) converter | its exact agent runs; a changed skill is refused |
| a **plain skill** (`SKILL.md` of instructions) | the `SKILL.md` in `~/.openrappter/skills/`, plus one small agent on the shelf that hands its instructions to the mind | never run; a skill that tells a tool to take over is never made into an ability |

Nothing is ever replaced. An agent made from a skill follows the skill while it is untouched; one the person edited
or deleted is theirs.

## Commands

On a Mac the program is `/Applications/OpenRappter.app/Contents/MacOS/openrappter`. On Windows it is
`openrappter.exe` in the folder it was unpacked to. Below it is written `openrappter`.

| Command | What it does |
|---|---|
| `openrappter --skills` | Lists every ability once: ready, on a shelf, checked skill, or instructions. Two answering to one tool name are named. |
| `openrappter --take-in` | Takes in the `SKILL.md` skills the person's other AI tools have (never one this shelf gave out, never one that takes a tool over); each becomes one ability. |
| `openrappter --add <path>` | Adds one agent file, `SKILL.md`, or skill folder from this computer. |
| `openrappter --add <github link>` | Adds one skill from a folder (`…/tree/<ref>/<path>`), a file (`…/blob/<ref>/<path>`) or a raw link. It is fetched at one commit, pinned (`<name>.source.json`), and refused over 5 MB, over 500 files, or if it points elsewhere. |
| `openrappter --add https://github.com/<owner>[/<repo>]` | Keeps every `SKILL.md` skill in that library, then offers to give them to the person's other AI tools. |
| `openrappter --shelf` | The libraries kept, and how many of their skills each AI tool on this computer has. |
| `openrappter --give <name\|all>` / `--take-back <name\|all>` | Copies kept skills to Claude Code, Codex CLI and GitHub Copilot CLI (`~/.agents/skills`), Gemini CLI and Hermes, or takes back only the copies it gave. A skill that tells a tool to take over is held back from `all`. |
| `openrappter --job "<words>"` | Queues an errand for whichever AI takes it. |
| `openrappter --next-job` | Prints the oldest waiting job, the agents on offer and the plain skills, as JSON. |
| `openrappter --job-answer <id> '<json or words>'` | `{"tool_calls": [...]}` runs agents and prints what they said; plain words finish the job; `{"failed": "<line>"}` hands it back to the person. |
| `openrappter --say "<words>"` | Asks once, the way the person would. |

## Where an ability runs

- **Chat and jobs see the same abilities:** OpenRappter's own Brainstem's agents, at the top of its agents folder
  (loaded) and on its shelves. Each folder inside it is a **shelf**: nothing on it is loaded until an ask needs it.
  Before each ask OpenRappter brings down the abilities whose name or description matches the ask (at least 2, even
  when many are loaded). Once a day it trims what is loaded back to 12 beyond its core files and shelves anything
  unused for 30 days. Every move is journaled; "undo the shelves" puts the last batch back.
- **Jobs** also carry the plain skills as instructions. `--job` without a mind named for the run only queues the
  job; any AI then takes it with `--next-job` and answers with `--job-answer <id> -` (the answer on standard input,
  never quoted on a command line).

## Writing an agent file

```python
from agents.basic_agent import BasicAgent

class BatteryAgent(BasicAgent):
    def __init__(self):
        self.name = "Battery"
        self.metadata = {
            "name": "Battery",
            "description": "This computer's battery level and whether it is plugged in.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        }
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        return "Battery is at 100% and plugged in."
```

Keep one job per file, use the standard library where you can, and return a short plain string. The
`description` is what decides when the agent is used, and which ask brings it down from a shelf.
