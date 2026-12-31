# raptr in the terminal

    raptr                       a conversation, in the folder you are in
    raptr -c                    go on with the last one of this folder
    raptr -p "sum up this log"  one task, and only the answer: cat build.log | raptr -p "what went wrong?"

It looks at your files, changes them and says what it does while it does it. Before it answers it reads the notes a project keeps for any AI: `AGENTS.md`, or `CLAUDE.md` where there is none, from the top of the repository down to your folder.

## What you can type

| | |
| --- | --- |
| `@name` | A file or folder goes along with your question. Tab completes. |
| `!command` | You run it, not the AI. The AI sees what came out; `!!` keeps it from the AI. |
| `/new` `/resume` `/compact` | Begin anew, go back to an earlier conversation, sum up a long one. |
| `/model` `/tools` `/notes` `/voice` | Who answers, what it can use, which notes it read, answers said aloud on a Mac. |
| `/init` | The AI looks at the project and writes its `AGENTS.md`, or mends the one that is there. Words behind it go along: `/init only the tests`. |
| `/context` | How long this conversation has become. All of it goes along with every question. |
| `/rars` `/claude` `/pi` | [The other AIs](rars.md). One of them has the terminal until you leave it. |
| `/status` `/doctor` … | Every other command of raptr. |

**Keys.** Esc stops it, and gives your question back to change. What you send while it works waits its turn. A backslash and Enter begin a new line, as do Alt+Enter and Ctrl+J. Up and Down bring back what you sent, also in earlier sessions in this folder, and Ctrl+R finds it by its words. Shift+Tab switches to planning: it looks and answers with a plan, and nothing it could change runs until you press Shift+Tab again. What already runs when you press it goes on.

While a command you allowed runs, the last lines it printed stand under it. Ctrl+O shows all that came of what the AI did for your last question, as far as the AI got it.

`/undo` takes back what the AI changed in files for your last question, and once more the one before. A file that was changed since by you or by a command stays as it is, and it says so. What a command changed is not taken back, and after you leave `raptr` nothing is. Ctrl+C empties the line, and twice leaves. A long paste stands in the line as one sign, and goes along in full.

## Claude Code as the one who thinks

Where Claude Code is on your computer, `/model` offers its models too: `/model opus`, `fable`, `sonnet` or `haiku` for the newest of each, `/model claude:claude-opus-5-5` for one by its whole name. The choice stays for later conversations in the terminal, and `/model default` takes it back. `raptr -m opus` is for one time.

It is your own `claude`, started as it is and signed in by you, so it counts on your own plan. OpenRappter never sees that sign-in. Claude says what to do, and raptr does it with its own tools: what asks you first still asks. It answers only the person at this computer, in the terminal: never a chat app, a job, the web page or another member of the pack. What starts `raptr -p` on your computer counts as you there, also a command in a job. Where your own model is set as the only one, it is not asked at all.

`raptr claude` is something else: that is Claude Code itself.

## The raptr

The one beside your line is a raptr. Several of them, in more than one window or on more than one computer, are rappter. It runs while it works, and shows when something is done or went wrong. `/buddy` pets it. After `/buddy clicks` it hears your mouse as well. A terminal then leaves scrolling and selecting to raptr, so with the first turn of the wheel or press elsewhere the terminal gets the mouse back, until you type again.

## For scripts and other AIs

`raptr -p "…"` prints the answer and nothing else, and ends with 1 when there was none. `--json` gives one line of JSON with `answer`, `steps`, `model` and `chat`; go on with that one by `-r <chat>`. `-m <model>` chooses who answers. What is piped in is read to its end; a program that keeps the pipe open without using it should start raptr with `< /dev/null`.

## What it does not do by itself

Before a command that can change something outside a file, such as `npm test`, it asks you: yes, yes for exactly this one until you leave, or no. "Exactly this one" goes by its words: `npm test` stays allowed also when the AI has changed what `npm test` starts. You choose with a number or the arrows and then press Enter. While the command runs, Esc stops it and all it started. With `raptr -p` nobody is there to ask, so it is not run, and the answer says so. It can write files wherever you can, except where OpenRappter keeps its own settings, approvals and code, and in a repository's `.git` folder.

Conversations stay on this computer, in `~/.openrappter/transcripts`.
