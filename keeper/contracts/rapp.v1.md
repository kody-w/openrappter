# RAPP, v1 (as RarKeeper reads it)

RAPP is the standard at the bottom of the stack (L0): how an agent file is written, how it describes itself, and how a
RAR lists agents. This page describes it from the outside. RarKeeper never changes RAPP; if the standard moves, this
page follows it. The check itself lives in `src/rapp.rs` and reads files as text: nothing is run.

## An agent file (`*_agent.py`)

| Rule | What RarKeeper checks |
|---|---|
| File name | ends in `_agent.py` |
| One agent class | a `class <Name>Agent(BasicAgent)` (imported from `agents.basic_agent`) |
| `perform()` | the class defines `perform(self, **kwargs)` and returns a string |
| Runs alone | `python3 <file> <words>` exits 0 (checked by the RAR's own contract test, not by RarKeeper) |
| Manifest | a module-level `__manifest__ = { ... }` literal |

## The manifest (`rapp-agent/1.0`)

Required keys: `schema` (`"rapp-agent/1.0"`), `name`, `version`, `display_name`, `description`, `author`, `tags`,
`category`. `name` is `@publisher/<file stem>`, e.g. `@me/weather_agent` for `agents/@me/weather_agent.py`.
Common optional keys: `quality_tier`, `requires_env`, `dependencies`.

## A RAR (`rapp-registry`)

A git repo with `agents/@publisher/*_agent.py`, a `build_registry.py` that writes `registry.json`
(`schema: "rapp-registry/1.1"`) from the manifests, and a contract test. RarKeeper adds two open files of its own
beside them, both plain JSON:

- `orphans/index.json` (`rar-orphans/1`): agents filed as they were found, with origin, sha256 and `rapp`.
- `orphans/brainstems.json` (`rar-brainstems/1`): every Brainstem on a computer and its agents' status.

## What RarKeeper does with it

Every file it files is checked. A file that follows RAPP is marked `rapp: true`. One that doesn't is still filed,
byte for byte, and marked `rapp: false` with the reasons (`rapp_problems`), so nothing is lost and nothing is
rewritten. RarKeeper's own agent (`rar_keeper_agent.py`) follows RAPP.
