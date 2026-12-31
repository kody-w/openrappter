# OpenRappter's local RAR: digests

A **digest** is a product OpenRappter takes in. Each one is **a single Brainstem `agent.py` that is also a
controller** ([CONTROLLERS.md](../CONTROLLERS.md), and
[The Brainstem Controller Pattern](https://kody-w.github.io/brainstem-controllers/paper.html)). Its actions, its own
tests and the product's pin all live in that file, and it sets the product up from scratch.

- **One file per product.** `agents/@<publisher>/<name>_agent.py`, in RAR's single-file shape: a `__manifest__`,
  RAR's `rapp_sdk.py test` passes, and the file runs on its own.
- **It sets itself up.** Put the file in a Brainstem's `agents/` folder and ask it to set up, or put it in
  `~/.openrappter/controllers/<name>/` and run it once with `--setup` (the controller shelf only lists a controller
  with its proof, which setup makes). It runs its own checks; fetches the product's pinned
  release and checks its fingerprint; starts the product in its own instance; and, in a controller folder, lays down
  the controller shape the shelf looks for (`controller.json`, `chain.jsonl`, `tests.json`, `index.html`, `proof/`).
- **OpenRappter does not change.** The controller shelf finds the digest, so chat can use it at once.
- **Delete the file and the product is disconnected.** Its watcher stops the product's own instance, takes down
  its open cards, and removes the `.<name>/` folder it made beside the file.

```sh
python3 rar/agents/@kody-w/herd_agent.py --check   # its own tests
python3 rar/build_local_registry.py                    # rebuild registry.json
mkdir -p ~/.openrappter/controllers/herd && cp rar/agents/@kody-w/herd_agent.py ~/.openrappter/controllers/herd/
python3 ~/.openrappter/controllers/herd/herd_agent.py --setup   # once: checks, herdr from scratch, controller shape
# then, in chat: "what are my helpers doing?", or "start Copilot in ~/src/app and fix the failing test"
rm ~/.openrappter/controllers/herd/herd_agent.py       # disconnects herdr
```

| Digest | Product | What it gives OpenRappter |
|---|---|---|
| `@kody-w/herd_agent` 1.1.0 ([on public RAR](https://kody-w.github.io/RAR/a/@kody-w/herd_agent/)) | [herdr](https://herdr.dev) 0.9.5, Apache-2.0 | Runs every coding helper (Claude Code, Codex, Copilot CLI, Gemini CLI and more) headless. Each moment that needs the person, a question or a finished helper, is one card in OpenRappter's card. The helper's screen comes into the card only when it helps. |

The catalog has the shape of RAR's
[private RAR template](https://github.com/kody-w/RAR/tree/main/private-rar-template) (`rar.config.json`, role
`local`). A digest can go to public RAR the usual way, because it is already one agent file. Public RAR ties a name to
the account that submits it, so digests are kept under that account's namespace (`@kody-w`), byte for byte as published.
