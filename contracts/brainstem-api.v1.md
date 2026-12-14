# Brainstem API, v1 (as RarKeeper uses it)

This describes the global Brainstem (L0) from the outside. RarKeeper (L1) only reads this interface; it never changes
the Brainstem, its kernel files or its installer. If the Brainstem changes, this document follows it, not the
other way round. `tests/fixtures/fake_brainstem.py` is a recorded fake of exactly this surface, and the consumer tests
in `tests/cli.rs` run RarKeeper against it.

## Where it lives

| What | Default | RarKeeper config (`~/.rar-keeper/config.json`) |
|---|---|---|
| Kernel folder | `~/.brainstem/src/rapp_brainstem` (has `brainstem.py`) | `brainstem.dir` |
| Agents folder | `<kernel>/agents` | `brainstem.agents_dir` |
| Address | `http://127.0.0.1:7071` | `brainstem.url` |
| Who keeps it running | its own launchd job if it has one, else `~/.local/bin/brainstem` | `brainstem.keeper`, `brainstem.start` |
| A Brainstem with no kernel folder here | (none) | `brainstem.external: true` plus `brainstem.url` |

RarKeeper only talks to `127.0.0.1`. It never binds a port.

## `GET /health`

`200` with JSON. RarKeeper relies on:

| Key | Meaning |
|---|---|
| `status` | `"ok"` when healthy |
| `copilot` | `"✓"` when signed in; anything else (for example `"pending"`) means it needs sign-in |
| `version` | the kernel version, e.g. `"0.6.17"` |
| `agents` | list of loaded agent names |

Anything else is ignored. No answer, or not `200`, means "not answering".

## `POST /chat`

Request: `{"user_input": "<text>", "conversation_history": [], "session_id": "<id>"}`.
Response: `200` with `{"response": "<text>", ...}`. An empty or missing `response` counts as no answer.
RarKeeper sends one question at a time with its own facts attached and does not keep history.

## Agents folder

A folder of `*_agent.py` files that the Brainstem loads. RarKeeper may add exactly one file there,
`rar_keeper_agent.py` (a thin wrapper that calls the `rar-keeper` binary), and may move a file that won't even parse
into `.rar-keeper-aside/` with an undo. It never edits other agents in place.

## Installing and updating

Only through the official installer, pinned in `src/brainstem.rs` (`kody-w/rapp-installer`, commit and sha256),
run unmodified with its own `--version <commit>` option so the Brainstem it clones is pinned too. The installer asks
on the terminal, so RarKeeper runs it in a pseudo-terminal (the system's `script`) and answers from a fixed table
(`INSTALLER_ANSWERS`). It stops the installer once it prints `installed!`, because the installer would then run the
Brainstem in the foreground and start a sign-in; RarKeeper starts it in the background instead and leaves sign-in to
the Brainstem's own page. `scripts/installer_pin_check.py` fails CI if the pinned file's checksum or the questions it
can ask ever change (`--upstream` also watches the installer's main branch). Before an update RarKeeper takes a backup (no secrets); if `/health` or a test `/chat` fails
afterwards it puts the previous kernel commit back.

## Sign-in

Sign-in belongs to the Brainstem. When `/health` says it isn't signed in, RarKeeper puts one sentence on its own
`needs` queue telling the person where to sign in; it never handles tokens.
