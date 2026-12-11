# OpenRappter Pack

<img src="assets/icon/pack.svg" alt="OpenRappter Pack: a small pack of raptors" width="128" align="right">

**One raptor answers. A pack gets it done.**

**The open home for Brainstems and AI companions: one creature, on your computer, that does things for you and asks before it does anything new.**

[![test](https://github.com/kody-w/openrappter/actions/workflows/test.yml/badge.svg)](https://github.com/kody-w/openrappter/actions/workflows/test.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> [!NOTE]
> This is the relaunched OpenRappter. Looking for the older versions? The Swift Mac app is at tag
> `legacy-v2-swift` and the first framework at tag `legacy-v1`; their downloads stay on the
> [releases page](https://github.com/kody-w/openrappter/releases).

## What it is

OpenRappter Pack (OpenRappter for short) is one small program. It lives on one computer and is the front door for a Brainstem, the open AI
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
2. Mac: open the `.dmg`, drag OpenRappter Pack into Applications, then open it. It sits under the notch.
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
  OpenRappter starts its own, and its own thinks with the strongest model your account can use (Opus first) unless
  you pick one yourself.
- **A Brainstem you already have.** On first start OpenRappter looks for other Brainstems on this computer and asks,
  once each: **Use it** (it becomes OpenRappter's mind), **Copy its abilities**, or **Use its sign-in** (no second
  sign-in). Your Brainstem is never changed. Say "find my Brainstems" to see them again; `openrappter --estate` lists them.
- **Any other AI you already use** (Claude Code, Copilot CLI, Codex, others) can take a waiting job. The "Feed me"
  card gives them the `openrappter-jobs` skill; by hand it is `openrappter --next-job`, then
  `openrappter --job-answer <id> -` with the answer on standard input. OpenRappter does the careful part (cards,
  receipts, Undo).

## Feeding it

Once its mind is ready, one **Feed me** card shows what it can take in on this computer, with **Try one now** for a
first real result. Say "feed me" to see it again.

- **Abilities are agent files.** `openrappter --add <file or GitHub link>` puts one straight where chat can use it.
- **A `SKILL.md`** (from RAR, or any AI tool's skill) is kept in `~/.openrappter/skills/` and becomes one ability: a
  RAPP skill is checked against its fingerprint first; a plain one hands its instructions to the mind and never runs.
- **Your other AI tools' skills:** `openrappter --take-in` takes in the skills Claude Code, Copilot CLI, Codex,
  Gemini CLI and Hermes already have. `openrappter --give all` goes the other way.
- `openrappter --skills` lists every ability once: ready, on a shelf (brought down when an ask needs it), or from a
  skill. The full reference for AI agents is [skills.md](skills.md).

## Other products, through controllers

OpenRappter takes in other products (first: [herdr](https://herdr.dev), to run and steer every coding AI) without
changing itself. Each product is operated by one Brainstem controller in `~/.openrappter/controllers/<name>/`;
remove that folder and the product is disconnected. The rule and how it works: [CONTROLLERS.md](CONTROLLERS.md).

## When something is wrong

Say "something's wrong" (or run `openrappter --report`). It writes a report with nothing private in it (no words
you said, no names, paths, tokens or email addresses) and puts up one card: **Open GitHub** fills in an issue you can
read and change before you send it. Nothing is sent by itself.

To use it from a terminal by name, run `openrappter --cli` once.

## For builders

```bash
cargo test            # everything
cargo build --release # target/release/openrappter
```

Read [CREATURE.md](CREATURE.md) for how the creature behaves and [PRODUCT.md](PRODUCT.md) for what it is for.
Security reports: [SECURITY.md](SECURITY.md). Changes: [CHANGELOG.md](CHANGELOG.md). License: [MIT](LICENSE).
