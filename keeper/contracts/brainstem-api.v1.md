# Brainstem API, v1: the "userspace" RarKeeper relies on

This describes the global Brainstem (L1) from the outside. It is exactly what the Brainstem itself promises never to
break, its **userspace**, as defined in its own `RELEASING.md` (kody-w/rapp-installer at `542ad72`):

> "Userspace" here means the `/chat` request/response contract, the installer one-liners, the on-disk layouts
> (`~/.brainstem`, `.env`, `.copilot_token`, `.brainstem_data/`), and the agent contract (`*_agent.py` + `BasicAgent`
> + `perform()`). A release may fix, harden, or polish — it may never change what users and agents already rely on.

RarKeeper (L2) uses only these four things. It never edits the Brainstem, its kernel files or its installer, and it
never relies on anything outside userspace. `fakes/brainstem/fake_brainstem.py` is a recorded fake of this surface; the
consumer tests in `tests/cli.rs` run RarKeeper against it.

## 1. `/chat` and `/health` (from `rapp_brainstem/brainstem.py`)

`POST /chat` with `{ user_input, conversation_history?, session_id? }`:
- `user_input` (string, required, non-empty after trimming), else `400 {"error": ...}`.
- `conversation_history` (optional array of `{role, content}` objects), else `400`.
- `session_id` (optional; one is made if missing).
- `200` with `{"response": "<text>", ...}`. RarKeeper reads only `response`; empty or missing counts as no answer.
  It sends one question at a time with its own facts attached and no history.

`GET /health`: status, model, loaded agents and token state. RarKeeper relies on `status` (`"ok"` when signed
in to GitHub, `"unauthenticated"` when running without a token; both mean it is answering), `copilot` (`"✓"` when
signed in to Copilot), `version` and `agents` (names). No answer or not `200` means "not answering".
RarKeeper only ever talks to `127.0.0.1`, and never binds a port.

## 2. The installer one-liners

The official installer (`install.sh` / `install.ps1` / `install.cmd`) is run unmodified, pinned in `src/brainstem.rs`
to commit `542ad72` and its sha256, with its own `--version brainstem-vX.Y.Z` flag to pin the Brainstem it installs. It
asks no questions; when it finishes installing it runs the Brainstem in the foreground on whatever stdin it was given.
RarKeeper runs it with no terminal, waits for `/health`, and then supervises the Brainstem. `scripts/installer_pin_check.py`
re-checks all of this nightly against upstream `main` (drift watch) and opens an issue here on any change.

**Distributions.** A Brainstem may come from another distribution of the same kernel (another repo with the same
`rapp_brainstem/` layout). RarKeeper reads the checkout's `origin` and `rapp_brainstem/VERSION`, offers updates only
from that same distribution's `brainstem-v*` tags (never `main`, never a retracted tag), and never downgrades.

## 3. On-disk layout

| Path | Meaning | What RarKeeper does with it |
|---|---|---|
| `~/.brainstem/src/rapp_brainstem/` | the kernel (has `brainstem.py`, `VERSION`) | reads `VERSION`; never edits |
| `…/rapp_brainstem/agents/` | agents the Brainstem loads: its own `AGENTS_PATH` setting when set (relative = under the kernel folder, as the Brainstem resolves it), else RarKeeper's `brainstem.agents_dir`, else `agents/` | adds one file, `rar_keeper_agent.py`; loads deck agents as bare `.py`; moves a file that won't parse aside, with undo |
| `…/rapp_brainstem/soul.md` | the soul | backs it up and carries it |
| `…/rapp_brainstem/.brainstem_data/` | memory | backs it up and carries it (no secrets) |
| `…/rapp_brainstem/.env`, `.copilot_token` | secrets | never copied, logged or carried; from `.env` RarKeeper reads only the `AGENTS_PATH` line, nothing else |

## 4. The agent contract

`*_agent.py` files with a class extending `BasicAgent` and a `perform()` that returns a string (see `rapp.v1.md`).
The Brainstem runs only bare `.py` files: it has no card or deck code, and RarKeeper adds none to it. Loading a deck
means *shedding* each card to a bare `.py` in the agents folder. Only deck cards that wear a `__card__` and whose
shed agent follows RAPP (so the Brainstem's `*_agent.py` loader runs it) are loaded; the rest are listed as `skipped`.

## Tiers

L1 has three self-contained tiers: the local Brainstem (above), Hippocampus (Azure Functions) and Copilot Studio.
RarKeeper looks after the local tier only. Carrying an AI to the Hippocampus tier is a later milestone.

## Sign-in

Sign-in belongs to the Brainstem (its own `/login` flow). When `/health` says it isn't signed in, RarKeeper puts one
sentence on its own `needs` queue saying where to sign in; it never handles tokens.
