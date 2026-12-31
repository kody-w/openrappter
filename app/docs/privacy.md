# Privacy and data

**Everything it keeps stays on your computer, in `~/.openrappter`**: your talks, cards, receipts, skills, and every
pack room. OpenRappter has no account and no server of its own.

## What leaves your computer, and when

| What | Goes to | When |
|---|---|---|
| A sign-in code, then a GitHub token | `github.com`, `api.github.com` | When you sign in, and when the short-lived Copilot token expires. |
| Your message, recent conversation, the Brainstem's instructions and results of skills it ran | The AI account that answers: GitHub Copilot (`githubcopilot.com`), or Claude through your own Claude Code | Every time you ask something that is not private. |
| A picture of the one window in front | The same AI account | Only when you ask about it with Option, Shift and Space, and nothing private is in it. It is kept nowhere. |
| What broke in an ability, and that ability's code | The same AI accounts: one mends it, another checks it | When an ability fails. `openrappter --grow off` stops it. |
| A request for the models your account can use | GitHub Copilot's API | When a Brainstem first needs a model. |
| A request for the Brainstem's files, Python and its parts | `raw.githubusercontent.com`, `github.com`, `pypi.org` (or the place your pip settings name) | Once, at the first start, only when they are not on this computer. |
| A request for the latest release name | `github.com/kody-w/openrappter` | At most once a day. |
| The link of a skill you add | `github.com`, `api.github.com`, `raw.githubusercontent.com` | Only when you run `openrappter --add <link>`. |

**Private things stay here.** When what you say holds a password, a key, a card or bank number, or when you say that it is
private, it goes to no AI account. Apple's own model on your Mac answers, and without that model it tells you so. This
goes by the words: it can miss something, and it does not hide people's names.

Your password never passes through OpenRappter; you sign in on github.com. What GitHub does with Copilot requests is
covered by your Copilot plan's terms.

## Starter packs

- The first runs use only Python's standard library: no model, no network, no account.
- `--import` copies only `.md`, `.markdown`, `.txt` and `.json` files from the path you give; nothing else is read.
- The Content Pack exports clips to a folder on your computer and never uploads. The Scrubber removes the private
  words you give it and labels every export AI-generated. Check a clip before you post it.

## Who can talk to it

- Programs on this computer reach it through a file only your account can open, and at one address on this computer
  (`127.0.0.1`). No other computer can reach either.
- Your other computers reach it only after you join them (`openrappter --pack join`), with a code you compare and a yes on
  the other computer. Until then it opens nothing on your network. `openrappter --pack off` closes it.
- A new program that wants something becomes a card; nothing gets in until you press yes.

## Reports

`openrappter --report` leaves out your words, names, paths, tokens and email addresses, and sends nothing by itself.

## Removing it

`openrappter --uninstall` removes the program and tells you what it kept. Delete `~/.openrappter` to remove your data.
