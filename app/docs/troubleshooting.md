# Troubleshooting

## First, a report

Say "something's wrong", or run:

```bash
openrappter --report
```

It writes a report with nothing private in it (no words you said, no names, paths, tokens or email addresses) and
shows one card. **Open GitHub** fills in an issue you can read and change before you send it. Nothing is sent by
itself. Security problems go through [SECURITY.md](../SECURITY.md) instead.

## Common problems

**"I can't reach my mind" / it won't think.** You are not signed in, or the Brainstem is not reachable. Click
the creature and press **Sign in**. For GitHub Copilot, your GitHub account needs Copilot access; Claude Code or Apple's own
model on a new enough Mac answer without it.

**"I can't think yet".** On a computer without a Brainstem, the first start fetches one. It needs the internet once and
tries again by itself. A workplace that blocks downloads can name its own place for Python parts in the pip settings.

**Signed in, but a model fails.** On Copilot Business or Enterprise, your organization's policies decide which models
you may use. The Brainstem falls back to another model and retries.

**`openrappter: command not found`.** Run the full path once
(`/Applications/OpenRappter.app/Contents/MacOS/openrappter --cli` on a Mac), or use `openrappter.exe` from the
unpacked folder on Windows.

**`python3 packs/pack.py` fails.** Run it from the repository's top folder with Python 3. The packs need only the
standard library. Use `--root <folder>` if your home folder is not writable.

**A pack's first run says NOT VERIFIED.** In the Dev Pack, that is the point: the Checker caught the Builder's bug.
The next step fixes it.

**The Pack view shows no tiles.** It reads rooms from `~/.openrappter/synapse/`. If you ran a pack with `--root`,
the view is looking somewhere else.

**Cards don't pop up.** On a Mac they wait for a click on the creature. Right-click it and choose **Let cards pop up again**
to have them show by themselves; close three in a row without a look, and they wait again.

**A skill was refused.** A RAPP skill whose fingerprint does not match is refused whole. Get it again from its source.

**Undo a tidy or an errand.** Every one leaves a card with Undo; nothing is deleted.

## Starting over

`openrappter --uninstall` removes the program and keeps your data in `~/.openrappter`, and says so. Delete that
folder yourself if you want everything gone.
