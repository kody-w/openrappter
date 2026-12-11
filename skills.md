# OpenRappter skills: reference for AI agents

> **For AI agents.** This page describes OpenRappter 3.x, the app in this repository. The older Python and
> TypeScript framework that used to be described here is retired; its reference is kept at the
> [`legacy-v1`](https://github.com/kody-w/openrappter/blob/legacy-v1/skills.md) tag. Do not follow it for 3.x.
> To set OpenRappter up for a person, use [`skill.md`](skill.md) instead.

OpenRappter is one program that lives on a person's computer. Its mind is a Brainstem (a local agent server)
or any AI that takes its jobs. Everything it keeps is under `~/.openrappter`.

## Three kinds of skill

| Kind | What it is | How it is used |
|---|---|---|
| **agent** | One `*_agent.py` file: a `BasicAgent` with `metadata` and `perform()`. The default kind. | Run as code. |
| **rapp-skill** | A `SKILL.md` with a `metadata.agent-sha256` fingerprint and `scripts/agent.py`. | Turned back into its agent file by the pinned [rapp-skills](https://github.com/kody-w/rapp-skills) converter and run. A changed one is refused. |
| **skill** | A plain `SKILL.md` of instructions. | Handed to the AI as instructions. Never run as code. |

Skills live in `~/.openrappter/skills/`. A skill whose name is already there is never replaced.

## Commands

On a Mac the program is `/Applications/OpenRappter.app/Contents/MacOS/openrappter`. On Windows it is
`openrappter.exe` in the folder it was unpacked to. Below it is written `openrappter`.

| Command | What it does |
|---|---|
| `openrappter --skills` | Lists every skill in `~/.openrappter/skills/` and every agent at the top of its Brainstem's agents folder: kind, whether it is ready, name. Two answering to one tool name are named. |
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

- **Jobs** (`--job`, `--next-job`) are offered every ready agent and rapp-skill in `~/.openrappter/skills/` and at
  the top of its Brainstem's agents folder (shelved files are not offered), plus the agents OpenRappter carries
  itself. If two answer to one tool name, the one in `skills/` wins. `--job` without a mind named for the run
  only queues the job; any AI then takes it with `--next-job`.
- **Chat** goes to OpenRappter's own Brainstem, whose agents live in
  `~/.openrappter/kernel/src/rapp_brainstem/agents/`. Files at the top of that folder are loaded. Each folder
  inside it is a **shelf**: nothing on it is loaded until an ask needs it. Before each ask OpenRappter brings
  down the abilities whose name or description matches the ask (at least 2, even when many are loaded). Once a
  day it trims what is loaded back to 12 beyond its core files and shelves anything unused for 30 days. Every
  move is journaled; "undo the shelves" puts the last batch back.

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
