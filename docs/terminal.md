# raptr in the terminal

    raptr                       a conversation, in the folder you are in
    raptr -c                    go on with the last one of this folder
    raptr -p "sum up this log"  one task, and only the answer: cat build.log | raptr -p "what went wrong?"

It looks at your files, changes them and says what it does while it does it. Before it answers it reads the notes a project keeps for any AI: `AGENTS.md`, or `CLAUDE.md` where there is none, from the top of the repository down to your folder.

## What you can type

| | |
| --- | --- |
| `@name` | A file or folder goes along with your question, and a picture so that the AI sees it. Tab completes. You can also drag a picture into the window. |
| `!command` | You run it, not the AI. The AI sees what came out; `!!` keeps it from the AI. |
| `/new` `/resume` `/compact` | Begin anew, go back to an earlier conversation, sum up a long one. |
| `/model` `/tools` `/notes` `/voice` | Who answers, what it can use, which notes it read, answers said aloud on a Mac. |
| `/init` | The AI looks at the project and writes its `AGENTS.md`, or mends the one that is there. Words behind it go along: `/init only the tests`. |
| `/context` | How long this conversation has become. All of it goes along with every question. |
| `/rars` `/claude` `/pi` | [The other AIs](rars.md). One of them has the terminal until you leave it. |
| `/status` `/doctor` … | Every other command of raptr. |

**Keys.** Esc stops it, and gives your question back to change. What you send while it works waits its turn. A backslash and Enter begin a new line, as do Alt+Enter and Ctrl+J. Up and Down bring back what you sent, also in earlier sessions in this folder, and Ctrl+R finds it by its words. Shift+Tab goes round from asking first to [auto](#auto-mode) to planning. While it plans it looks and answers with a plan, and nothing it could change runs until you press Shift+Tab again. What already runs when you press it goes on.

While a command you allowed runs, the last lines it printed stand under it. Ctrl+O shows all that came of what the AI did for your last question, as far as the AI got it.

`/call` is a call with it, hands-free, on a Mac with macOS 26 or newer: it listens, shows what it heard, works, says the answer and listens again. What you say becomes words on the Mac itself, and only the words go to the AI you use. While it works or speaks the microphone is off. When a command needs your answer it says so, and you answer on the keyboard: no voice can say yes. In auto mode what was heard allows nothing by itself either, for anybody in the room may have said it, so there it asks more often than when you type. Hang up with Esc, or say goodbye; after five minutes without a word it hangs up by itself. The first call makes the part that listens, which needs Apple's command line tools, and the Mac asks whether your terminal may use the microphone.

`/undo` takes back what the AI changed in files for your last question, and once more the one before. A file that was changed since by you or by a command stays as it is, and it says so. What a command changed is not taken back, and after you leave `raptr` nothing is. Ctrl+C empties the line, and twice leaves. What a command of the AI left running, such as a server, goes on after that: the line below counts it, and when you leave it says which command it was and how to stop it. It does not see what made itself independent, such as a container or a service. A long paste stands in the line as one sign, and goes along in full.

## Auto mode

`/auto` lets ordinary work go on without asking you, and stays on in later sessions until `/auto off`. Shift+Tab switches it for this session only. A command that ran this way has `auto` before it.

It changes who looks at a command that would have asked you:

1. **Fixed rules come first, and what they catch no AI can say yes to.** They read a command as a shell does. Yours to answer: deleting folders (other than caches and builds that tools make again), deleting or writing over a file with something of yours in it (one that is neither exactly as the AI left it nor exactly as in the last commit), with `rm`, `mv`, `cp`, `>`, `tee`, `sed -i`, `sort -o`, `curl` or `wget`, unless you typed its name, working as the administrator, throwing work away in git or pushing it, publishing and deploying, services such as `gh` or `aws`, other computers, sending something out, sign-ins and keys, settings of this computer, of git or of its AIs, talking to the gateway or a Brainstem that runs here, and whatever cannot be read off the command.
2. **Then the model that works here is asked anew**, unless the command only looks at files in the folder. It gets what you typed, the steps so far, which of them failed or got your no, and the command. What you pasted is marked as such, and allows nothing; a line whose paste you changed, or one from an earlier session, counts as pasted too. It never sees a web page or what a command printed: that is where somebody else's words could come in. Only a clear yes counts. Doubt, a mistake or no answer within 30 seconds is a question to you, as before.

The rules know the usual forms of a command. No list knows them all, and a program can do anything whatever it is called, so the second look has to catch the rest.

It is the model you chose with `/model`. When a model on your own machines answers in its place, or is the only one, every command asks as before. Each look is one more short question to that model.

It can be wrong. It is for work you could live with going wrong, not for the only copy of something. What OpenRappter asks you elsewhere, on cards and in chat apps, is not changed by it, nor are `raptr -p` and jobs.

## Claude Code as the one who thinks

Where Claude Code is on your computer, `/model` offers its models too: `/model opus`, `fable`, `sonnet` or `haiku` for the newest of each, `/model claude:claude-opus-5-5` for one by its whole name. The choice stays for later conversations in the terminal, and `/model default` takes it back. `raptr -m opus` is for one time.

It is your own `claude`, started as it is and signed in by you, so it counts on your own plan. OpenRappter never sees that sign-in. Claude says what to do, and raptr does it with its own tools: what asks you first still asks. It answers only the person at this computer, in the terminal: never a chat app, a job, the web page or another member of the pack. What starts `raptr -p` on your computer counts as you there, also a command in a job. Where your own model is set as the only one, it is not asked at all.

`raptr claude` is something else: that is Claude Code itself.

## The raptr

The one beside your line is a raptr. Several of them, in more than one window or on more than one computer, are rappter. It runs while it works, and shows when something is done or went wrong. `/buddy` pets it. After `/buddy clicks` it hears your mouse as well. A terminal then leaves scrolling and selecting to raptr, so with the first turn of the wheel or press elsewhere the terminal gets the mouse back, until you type again.

## For scripts and other AIs

**Helpers** look into several questions at the same time: put `organs/helpers/helpers_agent.py` into `~/.openrappter/agents/` and say "use helpers, one for each folder". Each is a `raptr -p --look` of its own, at most eight, four at once, and 100 seconds for all of them. Take the file out, and raptr is as it was.

`raptr -p "…"` prints the answer and nothing else, and ends with 1 when there was none. `--json` gives one line of JSON with `answer`, `steps`, `model` and `chat`; go on with that one by `-r <chat>`. `-m <model>` chooses who answers. With `--look` it may read, search and open web pages, and cannot change anything; no conversation stays behind. What is piped in is read to its end; a program that keeps the pipe open without using it should start raptr with `< /dev/null`.

## What it does not do by itself

Before a command that can change something outside a file, such as `npm test`, it asks you: yes, yes for exactly this one until you leave, or no. "Exactly this one" goes by its words: `npm test` stays allowed also when the AI has changed what `npm test` starts. You choose with a number or the arrows and then press Enter. While the command runs, Esc stops it and all it started. With `raptr -p` nobody is there to ask, so it is not run, and the answer says so. It can write files wherever you can, except where OpenRappter keeps its own settings, approvals and code, and in a repository's `.git` folder.

Conversations stay on this computer, in `~/.openrappter/transcripts`.
