# Its own device

> openrappter should treat the entire device its instance is running on as fair game
>
> The owner, December 22, 2026

[Absorb](absorb.md) takes in what other machines have. This is the other half: what already lives on the machine an instance
runs on. Schedulers, watchers, backup scripts and helpers pile up there over the years, each built for a reason, and nobody
notices when one stops.

```sh
raptr device          # which of them fail or hang
raptr device --all    # everything that runs here by itself
raptr device --json
```

| System | Where it looks | What it can tell |
| --- | --- | --- |
| macOS | your LaunchAgents, your crontab | the last exit code; a run that lasts longer than the time to the next one (never before an hour, always after six) |
| Linux | user units in `~/.config/systemd/user` (or `XDG_CONFIG_HOME`), your crontab | what systemd reports as failed |
| Windows | scheduled tasks that are plainly yours: they run as you, without admin rights, and name you as their author | the last result code |

A PC may belong to an employer. Its management, security and update tools are left out altogether, and so is every
task that does not name you. A Mac's system-wide jobs in `/Library` are left out for the same reason.

On Linux and Windows a job that runs right now is listed as such; whether it has hung cannot be told there. No system gets more
than ten seconds to answer, PowerShell thirty.

Cron keeps no record of how a run went. There the last line of the log counts when it is a program's cry, such as
`KeyError: 'x'`. A job without a log is listed as leaving no trace.
Where the look did not get through, it says so: not seen is not well.

A resting gateway looks once an hour. Under **Resting** it then says how many jobs need a hand, and not which: their names and
paths are private, stay on this machine and go into no finding, message or pull request. Looking changes nothing.

## Keeping its body well

The computer is the body a rappter lives on. Five small `agent.py` files look after it. Each has one job, needs no AI, and also
looks in any Brainstem. What changes something works only in OpenRappter, which shows you the card. Name one and say what to do:

```sh
raptr --task "Health look"                    # disk, load, memory, jobs that fail
raptr --task "Network look"                   # does the internet answer, which part of the way fails, which drops there were
raptr --task "Jobs restart"                   # start what failed again
raptr --task "CleanUp clear"                  # old download caches, from its own short list
raptr --task "ColdStore store old-films"      # to your own private GitHub repository, then the Trash
raptr --task "ColdStore restore old-films"
raptr --task "ColdStore lock"                 # from now on encrypted, with a key of your own
raptr --task "Health look" --on RAPPTER-3     # the same on another computer of the pack
```

- **They ask first.** Restarting, clearing, storing and locking show you a card on that computer, every time. The yes stands for exactly
  what the card names (for caches: which ones, not their size to the byte): when that changes, nothing is done. A model cannot give
  it. In a plain Brainstem it could, so there these three only look.
- **"Tidy my computer"** means the whole of it. Without an AI the answer is how it is, how its way to the internet is, and what can go
  from the disk.
- **Network** tells apart whether this computer, your router or what lies behind it (the router itself or the provider) is the cause. To see
  whether somebody answers it opens a connection to `1.1.1.1`, `8.8.8.8` and `github.com` and closes it again. It remembers drops only when
  something looks regularly: add the ready-made job **Is the internet there?** on the Scheduled jobs page and switch it on. It looks every
  minute, during a drop every five seconds, and speaks up after it. Shorter ones than a minute can fall between two looks. `raptr "Network mend"` turns a Mac's Wi-Fi off
  and on after your yes, and only when that can help. It never touches the router.
- **ColdStore** needs the GitHub command (`gh`), signed in. It checks that the repository is private, stores in pieces, fetches
  everything back and compares each file. Only then does the folder go to the Trash, and the room comes free when you empty that.
  It holds folders in which something changed in the last 14 days, Git work that is only here, and files that look like a key or a
  password. No list of those is complete, so look at what the card names. Contents, links, dates and permissions come back;
  Finder tags do not. A store has two hours: give it very big folders in parts. Not on Windows yet.
- **ColdStore lock** encrypts what is stored from then on, with the program [age](https://github.com/FiloSottile/age), which you install
  yourself. File names and contents can then be read only with your key; a folder's name, its size and the number of its files still show. The key lies in
  `~/.cold-store/lock-key.txt` and nowhere else, and **without it nobody can open the folders, you neither**. So print it the same day:
  the [creature sheets](https://github.com/kody-w/RAR/blob/main/docs/CREATURE-SHEETS.md) hold it as three folded QR codes. One sheet and a
  chant only you know open it, or any two sheets. When the key is missing or is another one, ColdStore
  stops instead of storing unlocked. On a new computer `restore` doesn't know your old stores yet: write the key into a file `lock-key.txt`
  and open them by hand, with the line that each release in your repository tells you.
- **Another computer of the pack** can ask for all of this. It hears how much and how many, never names or places.
- **They are swappable.** They lie in `~/.openrappter/body/`. Change one, replace it or take it out, and the next question knows:
  no restart. An update leaves a file you changed or removed alone.
- **So is what came built in.** An `agent.py` in `~/.openrappter/agents/` whose metadata says `"replaces": "Shell"` and whose name is
  `Shell` takes that agent's place. Take the file out and the built-in one is back.

An agent that watches by a schedule answers with `"quiet": true` when there is nothing to tell. That run then leaves no line in the list of runs
and sends no message. In a job of several steps, all are told.

For your own agent files: `"asks_first": ["clear"]` in the metadata turns an answer with `"status": "asks"`, a `title`, a `detail`
and a code in `approved` into such a card. `"takes_seconds"` allows more than two minutes, up to two hours.
`"says": {"open the notice board": {"action": "open"}}` names sentences that mean exactly one thing. They then work without an AI too, and stand in
the answer to `raptr "what can you do?"`. Each begins with "open", "show", "start", "play", "read", "check" or "close" and
goes on with the agent's own name in words (`NoticeBoard`: "notice board"), and none with a word that something built in listens to ("memory", "weather",
"timer") or with another agent's name beside its own is taken, so that no file gets a sentence that is meant for something else.

## Scheduled jobs without an AI

A job must not stop because an account has nothing left. So OpenRappter does each one in the first of these ways that works:

1. **Its steps are named.** `Health look`, one step on each line: an agent, what it should do, and values only as `name="value"`.
   Those agents do it, and no AI is asked, ever. With any other word in it, it is a job for an AI.
2. **An AI does it:** the cloud model, or [a model of your own](local-model.md) when the cloud is out.
3. **It is practiced.** When an AI took the very same steps twice running, with the same values, those steps are done again
   without one. The answer says that nobody has read it. Jobs that changed an agent, or sent a message after looking at
   something, are never repeated this way.
4. **It waits.** It counts as waiting, not as failed; it stays switched on, and is done once an AI answers (looked for every
   five minutes). Several missed times are made up for once. What an AI had begun and could not finish is not begun again by itself.

**You hear what came of it where you asked for it:** on the screen when you asked in the window, in the chat when you asked there
(on the screen too once that chat is deleted).
A job that goes wrong each morning is not told each morning: the first time, the second, then every seventh, and when it works
again. A job asked for in somebody else's chat, such as Telegram, tells nobody there, as it runs as a job of this computer.

**One that came due while this computer slept or was off is done once it is back,** half a minute after, and only once however many
times were missed. Jobs that come more than once an hour are not made up for after it was off.

A step that needs your yes puts up its card, and the job goes on from there. When OpenRappter starts anew before you answered,
that card no longer counts, and the job asks again at its next time. The steps lie in `~/.openrappter/cron-steps.json`,
readable only by you. The self-builder follows the same rule: an account with nothing left is no failed try, and it uses the
other assistant when that one can.

## Found code is memory

Somebody wrote such a job because they wanted something. Its code, documents, tests and log are the record of that wish, whoever
built it and whether or not OpenRappter had a part in it. So a found job is not a rival to replace or a file to copy. It is
something to understand.

Taking one over is a succession, and is **not built yet** ([#773](https://github.com/kody-w/openrappter/issues/773)):

1. **Read the intent:** a short list of what the job promises, each with the place that says so. The owner sees it.
2. **Grow it:** the instance keeps those promises its own way, in its home and not in `main`.
3. **Shadow:** both run, and the new one only says what it would do. The two are compared.
4. **Step in,** after the owner's yes for that job. The ancestor is switched off and kept, never deleted.
5. **Step back by itself** when a promise is broken.

Never both acting at once, and never neither.
