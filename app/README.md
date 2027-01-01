**Your AI lives on.**

# OpenRappter

<img src="assets/icon/pack.svg" alt="OpenRappter: a small dinosaur" width="128" align="right">

**The AI that eats other AIs. Specialization is for insects.**

A small dinosaur at the top of your screen (on Windows, by the clock). Talk to it or type. It uses the AI accounts you already have, does small jobs
on your computer, and asks before it does anything new. Free for people and AI agents.

## Try it

1. **Mac:** `curl -fsSL https://kody-w.github.io/openrappter/app.sh | bash`
   **Windows:** the zip on the [releases page](https://github.com/kody-w/openrappter/releases/latest).
2. Click the dinosaur and press **Sign in**.
3. Ask for something in plain words, or hold Option and Space and say it (Mac).

Nothing has to be installed first. A new computer without a Brainstem or Python gets a copy of its own at the first start;
that takes less than a minute on a good line, once.

**Something wrong?** Say "something's wrong". Your report is not sent by itself.

**Want it gone?** `openrappter --uninstall` removes it and tells you what it kept.

---

*Everything below is detail. You don't need it to get started.*

> [!NOTE]
> This is the app's code, in one program. It came here from the branch `one` at version 4.71.0, where its history is, and becomes
> the window of [one OpenRappter](../docs/one-product.md). What stayed on that branch: the pictures and films of its releases, its
> blog, its old workflows, and the parts that call themselves paid (`keeper/` there).

## What it does

| | |
|---|---|
| **One door** | Everything goes through `/chat`, asked and answered exactly as a [Brainstem](https://github.com/kody-w/rapp-installer) does it. |
| **All your AI accounts** | A GitHub Copilot sign-in and Claude Code, whichever has room. When one does not answer, the next one goes on. |
| **Private stays home** | A password, a key, a bank number, or anything you call private goes to no account. Apple's model on your Mac answers. [How far that goes](docs/privacy.md) |
| **Talk over it** | Start talking and it stops. Say "stop" and it is quiet. (Mac) On Windows, hold Ctrl, Alt and Space: it stops and listens. |
| **Teach it, take it back** | "Learn to ..." makes a new ability, tried before it stays. "Undo what you learned" takes it back. |
| **It mends itself** | What breaks in a chat is mended in a copy, tried in a sandbox, read by a second AI, and only then put in place. `openrappter --grow` shows what it did, `--grow off` stops it. (Mac) |
| **Your computers as a pack** | Any of them can lead: `openrappter --pack join`, then `openrappter --lead swarm "..."`. A question can be answered from any of them. |
| **The herd and the binder** | Every helper with its own memory, and every ability as a card you can lay on the table. |

How each part is tested: `cargo test`. What a fresh copy must pass is the Brainstem's own five-minute interview, asked
through `/chat`: `python3 scripts/interview.py target/release/openrappter`.

## From a terminal

On a Mac the program is `/Applications/OpenRappter.app/Contents/MacOS/openrappter` (`openrappter.exe` on Windows);
`openrappter --cli` puts it on your path.

```bash
openrappter --say "What can you do?"
openrappter "plan my week from todo.md"   # small jobs, in plain words
openrappter inbox                         # what it finished and what waits for you
openrappter --pack                        # your other computers
openrappter --grow                        # what it mended by itself
```

## Starter packs

Ready sets of helpers that check each other. Their first runs need no model, no network and no account:
[Dev](docs/packs/dev.md), [Research](docs/packs/research.md), [Daily Ops](docs/packs/daily-ops.md),
[Personal Twin](docs/packs/personal-twin.md), [Launch](docs/packs/launch.md), [Company](docs/packs/company.md),
[Data](docs/packs/data.md), [Content](docs/packs/content.md).

## More

[Quickstart](docs/quickstart.md) · [FAQ](docs/faq.md) · [Troubleshooting](docs/troubleshooting.md) ·
[Privacy and data](docs/privacy.md) · [Controllers](CONTROLLERS.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md)

## For builders

```bash
cargo test                      # everything
cargo build --release           # target/release/openrappter
BIN=target/release/openrappter VERSION=0.0.0 scripts/build-mac-app.sh
```

One program in Rust, with Swift for the ears, the keys and Apple's model. The Brainstem stays Python and is never edited.
Read [CREATURE.md](CREATURE.md) for how the creature behaves and [PRODUCT.md](PRODUCT.md) for what it is for.

## License

See [LICENSE](LICENSE) and [NOTICE](NOTICE).
