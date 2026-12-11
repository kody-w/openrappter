# Quickstart

## 1. Install the app

Download the latest release from the [releases page](https://github.com/kody-w/openrappter/releases/latest):

- **Mac:** `OpenRappter-mac.dmg`. Open it, drag OpenRappter Pack into Applications, open it. It sits under the notch.
- **Windows:** `openrappter-windows-x64.zip`. Unpack it and double-click `openrappter.exe`. It sits by the clock.

## 2. Sign in

Click the creature and choose **Sign me in**. A GitHub page opens with a code on your clipboard; paste it there. You
need a GitHub account with access to GitHub Copilot; your password never passes through OpenRappter.

No Copilot? Another AI you already use can take waiting jobs instead (see the [FAQ](faq.md)).

## 3. Ask something

Type in the box and press Return, or from a terminal:

```bash
openrappter --say "What can you do?"
```

On a Mac the program is `/Applications/OpenRappter.app/Contents/MacOS/openrappter`; `openrappter --cli` puts it on
your path.

## 4. Try a starter pack

The starter packs live in this repository's `packs/` folder and need Python 3. Their first runs use no model, no
network and no account.

```bash
git clone https://github.com/kody-w/openrappter.git
cd openrappter
python3 packs/pack.py list          # the packs
python3 packs/pack.py try dev       # install the Dev Pack and run it once
```

Then pick the one that fits: [Dev](packs/dev.md), [Research](packs/research.md), [Daily Ops](packs/daily-ops.md),
[Personal Twin](packs/personal-twin.md), [Launch](packs/launch.md), [Company](packs/company.md),
[Content](packs/content.md).

Rooms go in `~/.openrappter/synapse/homes/` (change with `--root`). Open the Pack view to watch them hand work to each
other.

## 5. Bring your own notes

```bash
python3 packs/pack.py install research --import ~/notes
```

Only `.md`, `.markdown`, `.txt` and `.json` files are copied, into that pack's import room. Nothing else is read.

## Next

[FAQ](faq.md) · [Troubleshooting](troubleshooting.md) · [Privacy and data](privacy.md)
