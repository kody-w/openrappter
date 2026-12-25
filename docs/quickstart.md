# Quickstart

## 1. Install the app

Download the latest release from the [releases page](https://github.com/kody-w/openrappter/releases/latest):

- **Mac:** in Terminal: `curl -fsSL https://kody-w.github.io/openrappter/app.sh | bash`. Or download `OpenRappter-mac.dmg`,
  drag OpenRappter into Applications and open it; Apple has not checked this file, so the first time macOS asks you to
  allow it under System Settings, Privacy & Security. The dinosaur sits at the top of your screen.
- **Windows:** `openrappter-windows-x64.zip`. Unpack it and double-click `openrappter.exe`. It sits by the clock. Hold Ctrl, Alt and Space to talk, or click it and type.

## 2. Sign in

On a new Mac, [the opening](opening.md) walks you through this and the rest. By hand:

Click the creature and press **Sign in**. A GitHub page opens with a code on your clipboard; paste it there. This needs a
GitHub account with access to GitHub Copilot; your password never passes through OpenRappter.

No Copilot? If you are signed in to Claude Code, it answers with that, and on a new enough Mac Apple's own model answers by
itself (see the [FAQ](faq.md)).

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
git clone -b one https://github.com/kody-w/openrappter.git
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
