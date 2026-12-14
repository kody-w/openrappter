# OpenRappter Pack

<img src="assets/icon/pack.svg" alt="OpenRappter Pack: a small pack of raptors" width="128" align="right">

**One raptor answers. A pack gets it done.**

**One helper on your computer that answers you, and a pack of helpers behind it that do the work, check each other,
and ask you before anything new happens.**

⭐ If OpenRappter helped you, [a star](https://github.com/kody-w/openrappter) helps other people find it.

[![test](https://github.com/kody-w/openrappter/actions/workflows/test.yml/badge.svg)](https://github.com/kody-w/openrappter/actions/workflows/test.yml)

> [!NOTE]
> This is a release candidate. Looking for the older versions? The Swift Mac app is at tag
> `legacy-v2-swift` and the first framework at tag `legacy-v1`; their downloads stay on the
> [releases page](https://github.com/kody-w/openrappter/releases).

## Why a pack

A single chat bot answers and grades its own homework. A pack splits the job: one helper does the work, another
re-checks it, and you see the result only after the check.

- In our test, the pack caught every false status report we planted — 3 of 3 — and accepted none. *(Small sample.)*
- One working day: 195 changes landed, zero reverted. *(One day, one owner.)*
- In a 300-task simulation, a pack working in parallel finished tasks in about a quarter of the time of a single
  worker. *(Simulation, not real users.)*

## Get started

See the [quickstart](docs/quickstart.md). In short:

1. Download the latest release from the [releases page](https://github.com/kody-w/openrappter/releases/latest):
   `OpenRappter-mac.dmg` (Mac) or `openrappter-windows-x64.zip` (Windows).
2. Mac: open the `.dmg`, drag OpenRappter Pack into Applications, then open it. It sits under the notch.
   Windows: unpack the zip and double-click `openrappter.exe`; it sits by the clock.
3. Click it and choose **Sign me in**, or ask it something.
4. Try a starter pack from a copy of this repository:

```bash
python3 packs/pack.py list
python3 packs/pack.py try dev
```

The starter packs' first runs use only Python's standard library: no model, no network, no account.

## Starter packs

| Pack | Rooms | What you see |
|---|---|---|
| [Dev](docs/packs/dev.md) | Builder, Checker, Memory Keeper | The Checker re-runs the tests itself and says NOT VERIFIED before you saw the bug. |
| [Research](docs/packs/research.md) | Researcher, Fact Checker, Summarizer | Every claim comes back verified with a citation, contradicted, or unsupported. |
| [Daily Ops](docs/packs/daily-ops.md) | Triage, Planner, Reminder | Day two starts with day one's unfinished items. |
| [Personal Twin](docs/packs/personal-twin.md) | Voice, Notes | A reply in your voice; what your notes don't answer is asked, not guessed. |
| [Launch](docs/packs/launch.md) | Strategist, Channel Planner, Fact Checker, Scheduler | Launch drafts with every claim marked; posts with unverified claims are held. |
| [Company](docs/packs/company.md) | Founder, Builder, Checker, Launcher, Ops | One sentence in: a prototype, a launch plan and a claims sheet. |
| [Data](docs/packs/data.md) | Analyst, Calculator | The model never does the arithmetic: a query runs on every row of your file in a sandbox, with the code beside the answer. |
| [Content](docs/packs/content.md) | Director, Writer, Narrator, Editor, Scrubber | A captioned clip of your pack at work, scrubbed and labelled AI-generated. Export only. |

## Which AI runs it

- **A Brainstem** on this computer, signed in with the GitHub Copilot account you already have. That is the default.
- **A Brainstem you already have.** On first start OpenRappter asks, once each: **Use it**, **Copy its abilities**,
  or **Use its sign-in**. Your Brainstem is never changed. `openrappter --estate` lists them.
- **Any other AI you already use** (Claude Code, Copilot CLI, Codex, others) can take a waiting job:
  `openrappter --next-job`, then `openrappter --job-answer <id> -` with the answer on standard input.

You pay for answers through your own Copilot plan; OpenRappter has no account, bill or AI key of its own. What
leaves your computer, and when: [privacy and data](docs/privacy.md).

## Everyday use

- **Errands** ("put my receipts from this week in one folder") end in one card with Open and Undo.
- **Nobody gets in without you**: a new program that wants something becomes a card until you say yes.
- **Skills from files**: `openrappter --add <file or GitHub link>`; `openrappter --skills` lists them all
  (reference for AI agents: [skills.md](skills.md)).
- **Something wrong?** Say "something's wrong" or run `openrappter --report`. Nothing is sent by itself. See
  [troubleshooting](docs/troubleshooting.md).
- **Want it gone?** `openrappter --uninstall` removes the program and tells you what it kept.

From a terminal the program is `/Applications/OpenRappter.app/Contents/MacOS/openrappter` on a Mac and
`openrappter.exe` on Windows; `openrappter --cli` puts it on your path. `openrappter --version` names the version.

## More

[Quickstart](docs/quickstart.md) · [FAQ](docs/faq.md) · [Troubleshooting](docs/troubleshooting.md) ·
[Privacy and data](docs/privacy.md) · [The Pack name](docs/pack.md) · [Controllers](CONTROLLERS.md) ·
[Changelog](CHANGELOG.md) · [Security](SECURITY.md)

## For builders

```bash
cargo test                      # everything
cargo build --release           # target/release/openrappter
python3 tests/packs_test.py     # the starter packs
```

Read [CREATURE.md](CREATURE.md) for how the creature behaves and [PRODUCT.md](PRODUCT.md) for what it is for.

## License

See [LICENSE](LICENSE) and [NOTICE](NOTICE).
