# {{REPO}}

Everything in its place. This is {{OWNER}}'s RAR (RAPP Agent Registry), kept by RarKeeper: agents made or found on this computer are filed here by themselves, and every change can be undone.

- `agents/@{{OWNER}}/` holds your agents; `orphans/@{{OWNER}}/` holds agents RarKeeper filed for you.
- `python3 build_registry.py` rebuilds `registry.json`; the contract test runs on every push.
