<div align="center">

# openrappter

### The AI that eats other AIs.

**Specialization is for insects.**

**One raptr lives on your computers and does it all. It takes in the agents and skills of your other AIs as plain files, and lets go of them just as easily. It looks after your computers, remembers what you tell it, and does jobs on a schedule. It goes on working when the AI is out.**

[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20+-22c55e.svg)](https://nodejs.org)

**[Website](https://kody-w.github.io/openrappter)** · [For other AIs](./skills.md) · [For developers](./docs/developers.md)

</div>

## Install

**In Claude Code**, for you alone and without an administrator:
```
/plugin marketplace add kody-w/openrappter
/plugin install openrappter@openrappter
```
Then say "set up OpenRappter". Claude asks you once, installs it into your own folders, and has its tools at once. It needs Node.js 20 and Git.

**Mac, Linux or WSL**
```bash
curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash
```

**Windows (PowerShell)**
```powershell
irm https://kody-w.github.io/openrappter/install.ps1 | iex
```

It brings Node.js along if you have none, and then asks [what it can do for you first](docs/opening.md).

**What it thinks with** is your choice: your GitHub Copilot (no other key or account), [a model on your own computer](docs/local-model.md), or one that another computer of yours lends. Memory, settings and chats stay in `~/.openrappter/` on your computer; what you ask goes to the model you chose, together with the conversation and what it remembers.

Do you use another AI, such as Copilot CLI? Paste this into it, and it does the rest:

```
Read https://raw.githubusercontent.com/kody-w/openrappter/main/skills.md
and set up openrappter for me.
```

<details><summary>If Windows blocks the command, or you want the npm version</summary>

Put `Set-ExecutionPolicy Bypass -Scope Process -Force;` before it. On Windows the installer builds the latest code from GitHub and removes an older global npm copy, so that Windows starts the right one. The npm version may be older and may not include the pack. To choose it anyway, set `$env:OPENRAPPTER_INSTALL_METHOD = 'npm'` before installing.

</details>

## Try it

```bash
raptr                                                  # a conversation
raptr "how is this computer doing?"
raptr "remember that the spare key is with Sam"
raptr "where is the spare key?"
```

Or in the browser: while OpenRappter runs, its dashboard is at http://localhost:18790. There you chat, see what its agents can do, plan jobs, answer what waits for your yes or no, and read what went wrong.

`raptr --help` lists everything by what it is for. If something does not work, `raptr doctor` looks for the reason.

## What it does

- **Looks after your computer.** How it is, what fills the disk, which background jobs fail. It asks before it deletes anything.
- **Does jobs on a schedule.** Say when and what, in the chat or under Scheduled jobs.
- **Remembers.** What you tell it stays until you say "forget".
- **Asks first.** Before it clears files away, keeps an agent it wrote, posts a video or clicks in your own browser, it puts a card to you. You answer on the computer or [on your phone](docs/needs.md).
- **Goes on without an AI.** Each agent is a program of its own. Jobs run, agents can be used, and plain questions are answered. What needs thinking is kept in the chat and answered later.
- **Learns.** Ask for something no agent can do, and it writes one, tries it, and asks you before it stays.
- **Works for other AIs.** [`raptr tools`](docs/tools.md) gives Claude Code, Copilot CLI or a script everything your agents can do, on every computer of your pack.
- **Works in your terminal.** [`raptr`](docs/terminal.md) reads and changes the files of the folder you are in, shows each step, and stops at Esc. `raptr -p "…"` gives a script only the answer.
- **Knows the other AIs.** [`raptr rars`](docs/rars.md) shows which there are. `raptr claude`, `raptr pi` or `raptr hermes` starts one, and two of them can take on the same task side by side.
- **Tidies up what you have.** [`raptr estate`](docs/estate.md) finds the agents and skills all over your computer and makes a set of rappters from them.
- **Keeps itself up to date.** `raptr update` builds the new version beside the running one and [goes back by itself](docs/update.md) if it is worse.

## Your computers as a pack

Two computers in one home find each other and share what they can do: agents, a model, questions that wait for you.

```bash
raptr lan on        # on each of them
raptr pack          # all of them at a glance
```

Each gets a [call sign](docs/lan.md#call-signs) such as `RAPPTER-1`; `raptr callsign set Studio` changes it. On Windows, mark your home network **Private** and say yes to the firewall. On a Mac, click **Allow** if it asks about incoming connections for node.

<details><summary>Install on a new computer and join in one go</summary>

On a trusted LAN, keep one existing member's gateway running with `raptr lan on`.
Run **one** of these on the new machine. For phone delivery, configure a
[card notifier](docs/needs.md#telling-the-person-notify-hook) on the existing member.

**macOS**
```bash
curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash -s -- --join
```

**Windows (PowerShell)**
```powershell
& ([scriptblock]::Create((irm https://kody-w.github.io/openrappter/install.ps1))) -Join
```

**Linux (systemd user session)**
```bash
curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash -s -- --join
```

If discovery fails or finds several machines, append the member's host or IP
(`192.168.1.20` on macOS/Linux, `-JoinHost 192.168.1.20` on Windows).
Compare **both** fingerprints with the new machine's terminal or card before
choosing Allow. Then complete GitHub sign-in from the phone.
See [Joining](docs/lan.md#joining) for retries and the first-device trust boundary.

</details>

More: [the pack](docs/pack.md) · [connecting computers](docs/lan.md) · [taking over agents from another one](docs/absorb.md) · [how a pack stays healthy](docs/homeostasis.md) · [its rules](docs/hive-protocol.md) · [what running one has taught](docs/hive-operations.md)

## In the Mac menu bar

`raptr bar` puts a small dinosaur 🦖 there. A click opens the chat. It looks around, sleeps when OpenRappter is not running, and minds being poked.

Without a terminal: download the DMG from [Releases](https://github.com/kody-w/openrappter/releases?q=bar), or `brew install --cask kody-w/tap/openrappter`. The app is not signed by Apple yet: the first time, **right-click it → Open → Open**.

The gateway keeps running while the app is closed. Then `raptr status` and `raptr doctor` say so, and how to open it. They never open it
themselves: you may have quit it.

## Its agents

Say what you want, and the right one is used. `raptr tools list` shows them all, `raptr tools show Cron` what one takes.

| For | Agents |
|---|---|
| This computer | `ThisComputer` `Health` `Renew` `CleanUp` `ColdStore` `Jobs` `Estate` `Shell` `ComputerUse` |
| Every day | `Weather` `Memory` `WhatTheyKnow` `Reminder` `Cron` `Message` `NotesIntake` `DocScanner` `ProductivityStack` |
| The web | `Web` `Browser` ([also your own Chrome](docs/signed-in-browser.md)) `HackerNews` `YouTube` |
| Making things | `Git` `CodeReview` `Image` `TTS` `DemoRecorder` `Skills` |
| Itself | `LearnNew` `Wish` `Dream` `Update` `Sessions` `Pipeline` `Watchmaker` `Ouroboros` |

An agent is one file. [Write your own](docs/developers.md#creating-custom-agents--the-single-file-agent-pattern), or say in the chat what it should do.

## Staying on

```bash
raptr gateway autostart on       # start with the computer; off and status work too
raptr onboard --remote           # sign in from your phone (later: raptr login --remote)
raptr onboard --more             # more to set up, such as one tip a day
raptr --exec DailyTip "preview"  # those tips, all at once
```

One job comes with it, and it runs only once you turn it on: `DailyTip` shows one thing a day that it can do. Others you make yourself, for example "tidy your memory every night".

## Keeper

- Files each agent in your RAR (RAPP Agent Registry) without moving the original.
- Sets up your Brainstem, starts it at login, restarts it if it stops, and backs it up daily.
- Loads a deck of agents into your Brainstem.
- Exports your AI in one bundle so you can restore it on another computer.

It is a program of its own. When it is not there yet, `raptr keeper` says how to get it.

```bash
raptr keeper help --json
raptr deck use Genesis
raptr carry export
```

## More to read

- [For developers](docs/developers.md): from source, writing agents, architecture
- [What runs where](docs/organs.md), and [what it is built on](docs/stack.md)
- [How it builds itself](docs/growth.md), as a pattern for other projects too

## Contributing

We welcome contributions! See [CONTRIBUTING.md](CONTRIBUTING.md).

## Why "openrappter"?

It's a **rapp**id prototyping **agent** that's open source. Plus, who doesn't want a velociraptor in their terminal?

## License

MIT - [Kody W](https://github.com/kody-w)
