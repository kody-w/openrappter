# Privacy and data

**Everything it keeps stays on your computer, in `~/.openrappter`**: your talks, cards, receipts, skills, and every
pack room. OpenRappter has no account and no server of its own.

## What leaves your computer, and when

| What | Goes to | When |
|---|---|---|
| A sign-in code, then a GitHub token | `github.com`, `api.github.com` | When you sign in, and when the short-lived Copilot token expires. |
| Your message, recent conversation, the Brainstem's instructions and results of skills it ran | GitHub Copilot's API (`githubcopilot.com`) | Every time you ask a model something. |
| A request for the models your account can use | GitHub Copilot's API | When a Brainstem first needs a model. |
| A request for the latest release name | `github.com/kody-w/openrappter` | At most once a day. |
| The link of a skill you add | `github.com`, `api.github.com`, `raw.githubusercontent.com` | Only when you run `openrappter --add <link>`. |

Your password never passes through OpenRappter; you sign in on github.com. What GitHub does with Copilot requests is
covered by your Copilot plan's terms.

## Starter packs

- The first runs use only Python's standard library: no model, no network, no account.
- `--import` copies only `.md`, `.markdown`, `.txt` and `.json` files from the path you give; nothing else is read.
- The Content Pack exports clips to a folder on your computer and never uploads. The Scrubber removes the private
  words you give it and labels every export AI-generated. Check a clip before you post it.

## Who can talk to it

- It listens on one socket file that only your account can open. It opens no network port.
- A new program that wants something becomes a card; nothing gets in until you press yes.

## Reports

`openrappter --report` leaves out your words, names, paths, tokens and email addresses, and sends nothing by itself.

## Removing it

`openrappter --uninstall` removes the program and tells you what it kept. Delete `~/.openrappter` to remove your data.
