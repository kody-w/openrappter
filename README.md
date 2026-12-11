# OpenRappter

**The open home for Brainstems and AI companions: one creature, on your computer, that does things for you and asks before it does anything new.**

[![test](https://github.com/kody-w/openrappter/actions/workflows/test.yml/badge.svg)](https://github.com/kody-w/openrappter/actions/workflows/test.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> [!NOTE]
> This is the relaunched OpenRappter. Looking for the older versions? The Swift Mac app is at tag
> `legacy-v2-swift` and the first framework at tag `legacy-v1`; their downloads stay on the
> [releases page](https://github.com/kody-w/openrappter/releases).

## What it is

OpenRappter is one small program. It lives on one computer and is the front door for a Brainstem, the open AI
"brain" that runs on your own machine. It:

- **does errands for you** ("put my receipts from this week in one folder") and leaves one card with Open and Undo;
- **tidies one folder at night** if you turn it on, keeps a receipt, never deletes, and Undo puts everything back;
- **asks before anyone gets in**: a new program that wants something becomes a card, and nobody is let in until you say yes;
- **learns skills from files**: drop one in a folder, or give it a GitHub link.

Everything it keeps stays in `~/.openrappter` on your computer.

## Install (under an hour, most of it waiting)

1. Download the latest release for your computer from the
   [releases page](https://github.com/kody-w/openrappter/releases/latest):
   `OpenRappter-mac.dmg` (Mac) or `openrappter-windows-x64.zip` (Windows).
2. Mac: open the `.dmg`, drag OpenRappter into Applications, then open it. It sits under the notch.
   Windows: unpack the zip and double-click `openrappter.exe`; it sits by the clock.
3. Click it and choose **Sign me in**, or ask it something.

From a terminal the program is `/Applications/OpenRappter.app/Contents/MacOS/openrappter` on a Mac, and
`openrappter.exe` in the unpacked folder on Windows. Written `openrappter` below:

```bash
openrappter --version
openrappter --say "What can you do?"
```

(`openrappter-mac-universal.tar.gz` holds the bare program, for people who start it from a terminal: `./openrappter`.)

Want it gone? `openrappter --uninstall` removes the program (on Windows it names the one file to delete) and tells you what it kept (your talks, cards and skills).

## Which AI runs it

- **A Brainstem** on this computer, signed in with the GitHub Copilot account you already have. That is the default.
- **Any other AI you already use** (Claude, Copilot, others) can take a waiting job: `openrappter --next-job`, then
  `openrappter --job-answer <id> "<answer>"`. OpenRappter does the careful part (cards, receipts, Undo).

## Three kinds of skill

The full reference for AI agents (every command, and where each kind runs) is [skills.md](skills.md).

Put any of these in `~/.openrappter/skills/`, or run `openrappter --add <github link>`. See them with `openrappter --skills`.

1. **Agent file** (`something_agent.py`): a small Python file that does one job. The default kind.
2. **RAPP skill** (a `SKILL.md` with a fingerprint): turned back into its agent file and checked first; a changed one is refused.
3. **Plain skill** (a `SKILL.md` of instructions): handed to the AI as instructions; never run as code.

## For builders

```bash
cargo test            # everything
cargo build --release # target/release/openrappter
```

Read [CREATURE.md](CREATURE.md) for how the creature behaves and [PRODUCT.md](PRODUCT.md) for what it is for.
Security reports: [SECURITY.md](SECURITY.md). Changes: [CHANGELOG.md](CHANGELOG.md). License: [MIT](LICENSE).
