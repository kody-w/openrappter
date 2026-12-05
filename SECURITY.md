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

## Supported versions

The latest stable release gets fixes. Preview releases get fixes in the next preview.
