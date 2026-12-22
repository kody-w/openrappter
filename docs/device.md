# Its own device

> openrappter should treat the entire device its instance is running on as fair game
>
> The owner, December 22, 2026

[Absorb](absorb.md) takes in what other machines have. This is the other half: what already lives on the machine an instance
runs on. Schedulers, watchers, backup scripts and helpers pile up there over the years, each built for a reason, and nobody
notices when one stops.

```sh
openrappter device          # which of them fail or hang
openrappter device --all    # everything that runs here by itself
openrappter device --json
```

| System | Where it looks | What it can tell |
| --- | --- | --- |
| macOS | your LaunchAgents, your crontab | the last exit code; a run that lasts longer than the time to the next one (never before an hour, always after six) |
| Linux | user units in `~/.config/systemd/user`, your crontab | what systemd reports as failed |
| Windows | scheduled tasks that are plainly yours: they run as you, without admin rights, and you made them; one that names no author, when what it starts lies in your own folder (`AppData` is not that) | the last result code |

A PC may belong to an employer. Its management, security and update tools are left out altogether, and so is any task it is not
sure about. A Mac's system-wide jobs in `/Library` are left out for the same reason.

On Linux and Windows a job that runs right now is listed as such; whether it has hung cannot be told there. No system gets more
than ten seconds to answer, PowerShell thirty.

Cron keeps no record of how a run went. There the last line of the log counts when it is a program's cry, such as
`KeyError: 'x'`. A job without a log is listed as leaving no trace.
Where the look did not get through, it says so: not seen is not well.

A resting gateway looks once an hour. Under **Resting** it then says how many jobs need a hand, and not which: their names and
paths are private, stay on this machine and go into no finding, message or pull request. Looking changes nothing.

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
