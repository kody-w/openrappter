# Security

## Report a problem

Please do not open a public issue. Use GitHub's private report:
**Security → Report a vulnerability** on this repository. You will hear back within a week.

## What OpenRappter promises

- It listens on one socket file that only your account can open (mode 0600). It opens no network port.
- A new home admits nobody. Every new caller becomes a card, and nothing gets in until you press yes.
- By default it talks only to a Brainstem on this computer (`127.0.0.1`). It reaches the internet only when you ask (`--add <link>`, `--update`).
- It never deletes your files. Tidying and errands keep a receipt, and Undo puts things back.
- `--uninstall` keeps your data in `~/.openrappter` and tells you so.
- Skills from a link are pinned to one commit; a RAPP skill whose fingerprint does not match is refused.
- Plain skills are instructions only and are never run.

## Starter packs

- A pack's first run uses only Python's standard library and reaches no network.
- Each pack's agents are plain single-file Python copied into its own rooms under `~/.openrappter/synapse/homes/`
  (or `--root`). They run with your account's rights, like any script you run; read them in `packs/agents/` first.
- `--import` copies only `.md`, `.markdown`, `.txt` and `.json` files from the path you give.
- The Content Pack exports to a local folder and never uploads. Its Scrubber removes the private words you give it;
  check every clip yourself before you post it.
- A way a pack could read or send something it should not is a security problem: report it privately as above.

What leaves your computer, and when: [docs/privacy.md](docs/privacy.md).

## Supported versions

The latest stable release gets fixes. Preview releases get fixes in the next preview. Release candidates (such as
Pack rc1) get fixes in the next release candidate or the final release.
