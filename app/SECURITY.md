# Security

## Report a problem

Please do not open a public issue. Use GitHub's private report:
**Security → Report a vulnerability** on this repository. We triage within 72 hours, and fix or mitigate a
high-severity issue within 14 days (ENGINEERING.md §6).

## What OpenRappter promises

- It listens on one socket file that only your account can open (mode 0600), and at one address that only this computer can reach
  (`127.0.0.1`). It opens nothing on your network, unless you join your own computers (`openrappter --pack join`).
- A new home admits nobody. Every new caller becomes a card, and nothing gets in until you press yes.
- By default it talks only to a Brainstem on this computer (`127.0.0.1`). What goes out, and when, stands in
  [privacy and data](docs/privacy.md): the AI account you signed in to, and a few looks at GitHub.
- It never deletes your files. Tidying and errands keep a receipt, and Undo puts things back.
- `--uninstall` keeps your data in `~/.openrappter` and tells you so.
- Skills from a link are pinned to one commit; a RAPP skill whose fingerprint does not match is refused.
- Plain skills are instructions only and are never run.

## Threat model (the stack layer; reviewed every major release)

OpenRappter is the top layer (LAYERS.md). It talks to the layers below only through their contracts.

| Asset | Threat | What stops it |
|---|---|---|
| The Brainstem (L1) | OpenRappter patching or restyling it | It never writes the Brainstem's code or soul; `layer_lint.py` and `brand_lint.py` fail the build; the stack tests check its files are byte-for-byte unchanged. |
| Your sign-in | Copied, moved or overwritten | OpenRappter never writes a sign-in into your Brainstem; a sign-in is the Brainstem's own job. |
| Other AIs' settings | Silently edited | Only `openrappter connect`, on request, with a ledger; `disconnect` restores each file exactly. |
| Hand-off | A task run somewhere it can write your files | Each hand-off runs in its own folder under `~/.openrappter/handoff/`, with the other AI's own permission rules. |
| The MCP server | Another AI answering a decision for you | `answer` refuses cards only a person may decide and records `by: mcp` on the others. |
| Summoned cards | A card swapped in transit | The keeper checks the card's sha256 against its seed before filing; OpenRappter never writes card files itself. |
| Your data | Kept only inside OpenRappter | `carry` keeps an open copy in your Brainstem's data folder, secrets excluded; the uninstall test checks nothing is lost. |
| Installs and updates | A tampered download | `bundle.lock` pins every component's sha256; release assets are cosign-signed by the release workflow; a build that won't start is rolled back. |
| The network | A port someone else can reach | It listens on `127.0.0.1` only, and takes no call that another web page or another name for this computer sends. A pack opens one port, after you joined it; each computer in it was let in with a code and a yes. |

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
